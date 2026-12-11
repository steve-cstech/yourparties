#!/usr/bin/env node
// Publish an over-the-air update to the store builds, safely.
//
//   npm run app:update -- --message "What changed"      (from the repo root)
//   npm run app:update -- --message "…" --dry-run       (build and check, no publish)
//
// The command is in the ROOT package.json on purpose. The scripts in mobile/package.json
// (and mobile/.gitignore) are part of the app's native fingerprint, so adding one there
// changes the runtime version and updates stop reaching the installed apps (done by
// mistake on 2026-11-26, caught by a test publish to a branch no channel serves).
//
// Why not the bare `eas update`: the update is bundled on THIS Mac, and
// EXPO_PUBLIC_SITE_URL — where the app sends the session and every held host link — is
// inlined into the bundle. A value left over from local testing (exported in the shell,
// or in a gitignored mobile/.env* file) would point every installed app at the wrong
// server, and on iOS a bare-IP http address goes out unencrypted (security re-check,
// 2026-11-26). So this builds the bundle itself, checks it, and only then publishes
// that exact folder:
//
//   1. refuses unless the checkout is clean and is exactly main on GitHub, and its
//      native fingerprint is the store builds' (scripts/app-fingerprint.json): an update
//      with any other fingerprint reaches no installed app;
//   2. reports any leftover address on this machine;
//   3. builds the bundle with the live address pinned and .env files switched off;
//   4. reads the bundle back: iOS and Android must each carry the live address, and no
//      file may carry a leftover one. Any problem stops here, with nothing published;
//   5. hands that folder to eas-cli with --skip-bundler, so what is published is what
//      was checked. (If eas-cli bundled, it would lay the EAS project's hosted
//      variables over this machine's environment, after any check made here.)
//
// The bundle is therefore built WITHOUT the EAS project's hosted variables. The app
// reads one public value, EXPO_PUBLIC_SITE_URL, and it is pinned here; the test fails
// if the app starts reading another, which would then have to be set in bundleEnv.
// (Expo's own runtime also reads EXPO_PUBLIC_USE_RN_FETCH, which this project never sets.)
//
// mobile.yml rehearses 2 to 4 on every app change (`--rehearse <dir>`): a bad address is
// planted in the shell AND in a .env.local, and must be reported and kept out.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PLATFORMS,
  PRODUCTION_SITE_URL,
  bundleEnv,
  bundleProblems,
  easUpdateArgs,
  exportArgs,
  fingerprintProblems,
  gitProblems,
  parseArgs,
  rehearsalDirProblem,
  straySiteUrls,
} from './publish-app-update-core.mjs'

const MOBILE = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'mobile')
const say = (line = '') => console.log(line)
const fail = (lines) => {
  for (const l of [].concat(lines)) console.error(l)
  process.exit(1)
}
const list = (items) => items.map((p) => `  - ${p}`)

/** Every bundle under <dir>/_expo/static/js/<platform>/ (Hermes bytecode, or JS). */
function readBundles(dir) {
  const root = join(dir, '_expo', 'static', 'js')
  if (!existsSync(root)) return []
  const out = []
  for (const platform of readdirSync(root)) {
    const folder = join(root, platform)
    if (!statSync(folder).isDirectory()) continue
    for (const file of readdirSync(folder)) {
      if (/\.(hbc|js)$/.test(file)) out.push({ name: `${platform}/${file}`, bytes: readFileSync(join(folder, file)) })
    }
  }
  return out
}

/** The .env files Expo's loader would read from mobile/ (never .env.example). */
function localEnvFiles() {
  return readdirSync(MOBILE)
    .filter((f) => /^\.env(\..+)?$/.test(f) && f !== '.env.example')
    .map((name) => ({ name, text: readFileSync(join(MOBILE, name), 'utf8') }))
}

function git(args) {
  const r = spawnSync('git', args, { cwd: MOBILE, encoding: 'utf8' })
  if (r.status !== 0) fail([`git ${args.join(' ')} failed:`, (r.stderr || '').trim()])
  return r.stdout
}

/**
 * The app's own tools must come from mobile/node_modules. Left to itself, npx fetches a
 * missing one from the registry and carries on: with no packages installed it still
 * prints a fingerprint, a wrong one, which reads as "the app changed".
 */
function needAppPackages() {
  const missing = ['expo', 'expo-updates'].filter((p) => !existsSync(join(MOBILE, 'node_modules', p, 'package.json')))
  if (missing.length) {
    fail(`The app's packages aren't installed (${missing.join(', ')} missing from mobile/node_modules). Run \`npm ci\` in mobile/ and try again.`)
  }
}

/** This checkout's native fingerprint per platform, as expo-updates stamps an update. */
function fingerprints() {
  needAppPackages()
  const actual = {}
  for (const platform of PLATFORMS) {
    // The same pinned environment as the build and the publish, so all three read the
    // app config the same way. The output lists every source, so allow it to be large.
    const r = spawnSync('npx', ['--no', 'expo-updates', 'fingerprint:generate', '--platform', platform], {
      cwd: MOBILE,
      encoding: 'utf8',
      env: bundleEnv(process.env),
      maxBuffer: 64 * 1024 * 1024,
    })
    let hash = null
    try {
      hash = JSON.parse(r.stdout).hash ?? null
    } catch {
      hash = null
    }
    if (r.error || r.status !== 0 || !hash) {
      // A broken toolchain is not a changed app: show what the tool said, not advice
      // about native changes.
      const said = String(r.error?.message ?? r.stderr ?? '').trim().split('\n').slice(-6)
      fail([
        `The ${platform} fingerprint could not be worked out: \`npx expo-updates fingerprint:generate\` ${r.error ? 'did not run' : `exited with ${r.status}`}.`,
        ...said.map((l) => `    ${l}`),
        'Are the app’s packages installed and up to date? Run `npm ci` in mobile/ and try again.',
      ])
    }
    actual[platform] = hash
  }
  return actual
}

/** Problems with the native fingerprint, against the store builds' recorded one. */
function checkFingerprint() {
  const expected = JSON.parse(readFileSync(join(MOBILE, '..', 'scripts', 'app-fingerprint.json'), 'utf8'))
  return fingerprintProblems(expected, fingerprints())
}

/** Steps 2 to 4. Returns the leftovers found; exits if the bundle can't be built or is wrong. */
function buildAndCheck(dir) {
  const strays = straySiteUrls({ shell: process.env.EXPO_PUBLIC_SITE_URL, files: localEnvFiles() })
  if (strays.length) {
    say('Found a test address on this machine. It will NOT be used:')
    for (const s of strays) say(`  - ${s.where}: ${s.value}`)
    say()
  }
  // Start from nothing, so a file from an earlier export can't be published with this one.
  rmSync(dir, { recursive: true, force: true })
  needAppPackages()
  say(`Building the bundle, pinned to ${PRODUCTION_SITE_URL} …`)
  const built = spawnSync('npx', ['--no', ...exportArgs(dir)], { cwd: MOBILE, stdio: 'inherit', env: bundleEnv(process.env) })
  if (built.status !== 0) fail('The bundle could not be built. Nothing was published.')
  const bundles = readBundles(dir)
  const problems = bundleProblems(
    bundles,
    strays.map((s) => s.value),
  )
  if (problems.length) fail(['', 'The bundle is not safe to ship. Nothing was published:', ...list(problems)])
  say()
  say(`Checked ${bundles.length} bundle file(s): iOS and Android both talk to ${PRODUCTION_SITE_URL}, and no leftover address is in them.`)
  return strays
}

let args
try {
  args = parseArgs(process.argv.slice(2), { npmDryRun: process.env.npm_config_dry_run === 'true' })
} catch (err) {
  fail([String(err.message), '', 'Usage (from the repo root): npm run app:update -- --message "What changed" [--dry-run]'])
}

if (args.mode === 'fingerprint') {
  const wrong = checkFingerprint()
  if (wrong.length) fail(['The app’s native fingerprint has changed:', ...list(wrong)])
  say('OK: the native fingerprint is the store builds’, so an update from here reaches them.')
  process.exit(0)
}

if (args.mode === 'verify') {
  const bundles = readBundles(resolve(process.cwd(), args.dir))
  const problems = bundleProblems(bundles, args.forbid)
  if (problems.length) fail(['The bundle is not safe to ship:', ...list(problems)])
  say(`OK: ${bundles.length} bundle file(s) in ${args.dir}; iOS and Android both talk to ${PRODUCTION_SITE_URL}.`)
  process.exit(0)
}

if (args.mode === 'rehearse') {
  const dir = resolve(process.cwd(), args.dir)
  const unsafe = rehearsalDirProblem(relative(MOBILE, dir))
  if (unsafe) fail(unsafe)
  const strays = buildAndCheck(dir)
  if (args.expectLeftovers !== null && strays.length !== args.expectLeftovers) {
    fail(`Expected to find ${args.expectLeftovers} leftover address(es) on this machine, but found ${strays.length}.`)
  }
  say('Rehearsal passed.')
  process.exit(0)
}

// 1. Only main, exactly as it is on GitHub.
git(['fetch', '--quiet', 'origin', 'main'])
const problems = gitProblems({
  status: git(['status', '--porcelain']),
  head: git(['rev-parse', 'HEAD']).trim(),
  originMain: git(['rev-parse', 'origin/main']).trim(),
})
if (problems.length) fail(['Not publishing:', ...list(problems)])
const wrongFingerprint = checkFingerprint()
if (wrongFingerprint.length) fail(['Not publishing:', ...list(wrongFingerprint)])
say('The native fingerprint is the store builds’: installed apps will take this update.')

// 2 to 4. Build it here and check it. Nothing has been published if this stops.
const DIST = 'dist'
buildAndCheck(join(MOBILE, DIST))

// 5. Publish exactly that folder.
const command = ['npx', ...easUpdateArgs(args.message, DIST)]
say()
say(`${args.dryRun ? 'Would publish' : 'Publishing'} to the production channel:`)
say(`  ${command.map((c) => (/\s/.test(c) ? JSON.stringify(c) : c)).join(' ')}`)
if (args.dryRun) {
  say()
  say('Dry run: the bundle was built and checked. Nothing was published.')
  process.exit(0)
}
// The same pinned environment as the build: eas-cli reads the app config again here.
const published = spawnSync(command[0], command.slice(1), { cwd: MOBILE, stdio: 'inherit', env: bundleEnv(process.env) })
if (published.status !== 0) {
  fail([
    '',
    'eas-cli exited with an error. The update may or may not have gone out:',
    '  npx eas-cli update:list      to see what is published',
    '  npx eas-cli update:rollback  to undo it',
  ])
}
say()
say('Published. The bundle that went out is the one checked above.')
