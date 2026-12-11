// The rules behind scripts/publish-app-update.mjs, kept pure (no I/O, no imports) so
// test/unit/app-update-guard.test.ts can pin them. See that script for what it's for.
// They live here, not under mobile/, because Vercel leaves mobile/ out of its build and
// `next build` type-checks the tests: a test importing from mobile/ fails the deploy.

/** Where every store build of the app must send its requests: the live www host. */
export const PRODUCTION_SITE_URL = 'https://www.yourparties.com'

/** An update goes to both stores' builds, so both must be in the bundle folder. */
export const PLATFORMS = ['ios', 'android']

const NAME = 'EXPO_PUBLIC_SITE_URL'
const sameSite = (value) => value.replace(/\/+$/, '') === PRODUCTION_SITE_URL

/**
 * Command line.
 *   Publishing:  --message "<what changed>" (or -m), optional --dry-run.
 *   CI:          --check-fingerprint                          the native fingerprint still matches the store builds
 *                --verify-bundle <dir> [--forbid <text>]...   check a bundle on disk
 *                --rehearse <dir> [--expect-leftovers <n>]    everything but git and the publish
 * Anything else is refused, and so is a value that looks like another flag: a forgotten
 * message must never turn `--message --dry-run` into a real publish. `npmDryRun` is
 * npm's own --dry-run (`npm run app:update --dry-run -- …`), which npm keeps for
 * itself and hands over only as npm_config_dry_run.
 */
export function parseArgs(argv, { npmDryRun = false } = {}) {
  let message = null
  let dryRun = npmDryRun
  let dir = null
  let rehearse = null
  let expectLeftovers = null
  const forbid = []
  let explicitDryRun = false
  let checkFingerprint = false
  const value = (flag, i) => {
    const v = argv[i]
    // A value may not start with a dash (a message included): that is how a forgotten
    // value is told from the next flag.
    if (v === undefined || v.startsWith('-')) throw new Error(`${flag} needs a value after it (one that doesn't start with a dash)`)
    return v
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--message' || a === '-m') message = value('--message', ++i).trim()
    else if (a === '--dry-run') explicitDryRun = dryRun = true
    else if (a === '--check-fingerprint') checkFingerprint = true
    else if (a === '--verify-bundle') dir = value(a, ++i)
    else if (a === '--rehearse') rehearse = value(a, ++i)
    else if (a === '--forbid') forbid.push(value(a, ++i))
    else if (a === '--expect-leftovers') {
      const n = value(a, ++i)
      if (!/^\d+$/.test(n)) throw new Error('--expect-leftovers needs a whole number')
      expectLeftovers = Number(n)
    } else throw new Error(`unknown argument: ${a}`)
  }
  // One job per run: a publish flag beside a CI mode would be silently dropped, and the
  // person would think something had been published.
  const modes = [message !== null || explicitDryRun, dir !== null, rehearse !== null, checkFingerprint].filter(Boolean).length
  if (modes > 1) {
    throw new Error('use --message/--dry-run, --verify-bundle, --rehearse or --check-fingerprint on its own, not together')
  }
  if (checkFingerprint) {
    if (forbid.length || expectLeftovers !== null) throw new Error('--check-fingerprint takes no other option')
    return { mode: 'fingerprint' }
  }
  if (rehearse !== null) {
    if (forbid.length) throw new Error('--forbid goes with --verify-bundle')
    return { mode: 'rehearse', dir: rehearse, expectLeftovers }
  }
  if (expectLeftovers !== null) throw new Error('--expect-leftovers goes with --rehearse')
  if (dir !== null) return { mode: 'verify', dir, forbid }
  if (forbid.length) throw new Error('--forbid goes with --verify-bundle')
  if (!message) throw new Error('--message "<what changed>" is required: it is what `eas update:list` shows')
  return { mode: 'publish', message, dryRun }
}

/** The value a .env file gives EXPO_PUBLIC_SITE_URL (the last one wins, as in the loader), or null. */
export function siteUrlIn(text) {
  let found = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(?:export\s+)?EXPO_PUBLIC_SITE_URL\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    let value = m[1].trim()
    const quoted = /^(['"])(.*?)\1/.exec(value)
    value = quoted ? quoted[2] : value.replace(/\s+#.*$/, '').trim()
    found = value
  }
  return found
}

/**
 * Every place on this machine that sets the address to something other than the live
 * site: the shell, and mobile/.env* files. They are reported, kept out of the bundle
 * (bundleEnv), and then looked for in it (bundleProblems' `forbid`).
 */
export function straySiteUrls({ shell, files }) {
  const strays = []
  if (shell && !sameSite(shell)) strays.push({ where: 'this shell', value: shell })
  for (const f of files) {
    const value = siteUrlIn(f.text)
    if (value && !sameSite(value)) strays.push({ where: `mobile/${f.name}`, value })
  }
  return strays
}

/**
 * The environment the bundle is built in. Whatever the shell held for the address is
 * replaced by the live site, and EXPO_NO_DOTENV=1 stops Expo reading .env files at all
 * (what eas-cli itself sets when it bundles with --environment).
 */
export function bundleEnv(env) {
  return { ...env, [NAME]: PRODUCTION_SITE_URL, EXPO_NO_DOTENV: '1' }
}

/**
 * `npx` arguments to build the bundle: the same `expo export` eas-cli 27 runs for an
 * update (source maps and asset map dumped, both platforms, bundler cache cleared).
 */
export function exportArgs(dir) {
  return ['expo', 'export', '--output-dir', dir, '--dump-sourcemap', '--dump-assetmap', '--platform', 'ios', '--platform', 'android', '--clear']
}

/**
 * `npx` arguments to publish a bundle that has already been built and checked.
 * --skip-bundler is the point: eas-cli uploads exactly the folder that was inspected,
 * so nothing (not a variable hosted in the EAS project, which eas-cli would lay over
 * this machine's environment if it bundled) can change the address after the check.
 * --environment production is required from Expo SDK 55.
 */
export function easUpdateArgs(message, dir) {
  return [
    'eas-cli',
    'update',
    '--channel',
    'production',
    '--environment',
    'production',
    '--skip-bundler',
    '--input-dir',
    dir,
    '--message',
    message,
  ]
}

/**
 * Why a folder may not be used for a rehearsal build. The folder is emptied first, so
 * it must be a throwaway one: a name starting "dist", directly inside mobile/. `inside`
 * is its path relative to mobile/.
 */
export function rehearsalDirProblem(inside) {
  return /^dist[\w.-]*$/.test(inside)
    ? null
    : `--rehearse empties the folder it is given, so it must be a "dist…" folder directly inside mobile/ (got "${inside}").`
}

/**
 * Why an update built from this checkout would reach no installed app. An update is
 * stamped with the app's native fingerprint (runtimeVersion.policy = 'fingerprint') and
 * a store build only takes updates carrying its own. `expected` is the store builds'
 * (scripts/app-fingerprint.json); `actual` is this checkout's, per platform.
 */
export function fingerprintProblems(expected, actual) {
  const problems = []
  let moved = false
  for (const platform of PLATFORMS) {
    const recorded = expected[platform]
    if (typeof recorded !== 'string' || !/^[0-9a-f]{40}$/.test(recorded)) {
      // A slip in the record is not a change to the app: say which it is.
      problems.push(`There is no ${platform} fingerprint on record in scripts/app-fingerprint.json (it should be 40 hex characters).`)
    } else if (!actual[platform]) {
      problems.push(`The ${platform} fingerprint could not be worked out, so it can't be compared with the store builds'.`)
    } else if (actual[platform] !== recorded) {
      moved = true
      problems.push(
        `The ${platform} fingerprint is ${actual[platform].slice(0, 12)}, but the store builds have ${recorded.slice(0, 12)}: no installed app would take this update.`,
      )
    }
  }
  if (moved) {
    problems.push(
      'Something the native fingerprint reads has changed (app.json, a native package, a config plugin, or even the scripts in mobile/package.json or mobile/.gitignore), or the packages in mobile/node_modules are out of date (run `npm ci` in mobile/ first). Undo the change, or ship a store build and record its fingerprint in scripts/app-fingerprint.json.',
    )
  }
  return problems
}

/** Why this checkout may not publish: an update is main's code, nothing else. */
export function gitProblems({ status, head, originMain }) {
  const problems = []
  const changed = status.split('\n').filter((l) => l.trim()).length
  if (changed) {
    problems.push(`There are ${changed} uncommitted change(s) here. An update must be exactly what is on main.`)
  }
  if (head !== originMain) {
    problems.push(
      `This checkout is at ${head.slice(0, 7)}, but main on GitHub is at ${originMain.slice(0, 7)}. Publish from an up-to-date main.`,
    )
  }
  return problems
}

/**
 * What is wrong with an exported bundle folder. `bundles` are its files, named
 * "<platform>/<file>". Each of iOS and Android must have a bundle that carries the live
 * address: when any other value is inlined, the default in config.ts is folded away and
 * the address is simply absent (Hermes bytecode keeps string literals as plain text;
 * config.ts is the only place the app's code writes it, which the test pins). `forbid`
 * is text that must not appear in any file: the leftover values found on this machine.
 */
export function bundleProblems(bundles, forbid) {
  const problems = []
  const texts = bundles.map((b) => ({ name: b.name, text: b.bytes.toString('latin1') }))
  for (const platform of PLATFORMS) {
    const mine = texts.filter((b) => b.name.startsWith(`${platform}/`))
    if (mine.length === 0) {
      problems.push(`There is no ${platform} bundle to check.`)
    } else if (!mine.some((b) => b.text.includes(PRODUCTION_SITE_URL))) {
      problems.push(
        `The ${platform} bundle (${mine.map((b) => b.name).join(', ')}) does not contain ${PRODUCTION_SITE_URL}: it was built to talk to another server.`,
      )
    }
  }
  for (const b of texts) {
    for (const bad of forbid) {
      if (bad && b.text.includes(bad)) {
        problems.push(
          `${b.name} contains "${bad}", a test address found on this machine. Remove that setting and run again (if the text turns out to be a library's own, that also clears this).`,
        )
      }
    }
  }
  return problems
}
