import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PRODUCTION_SITE_URL,
  bundleEnv,
  bundleProblems,
  easUpdateArgs,
  exportArgs,
  fingerprintProblems,
  gitProblems,
  parseArgs,
  rehearsalDirProblem,
  siteUrlIn,
  straySiteUrls,
} from '../../scripts/publish-app-update-core.mjs'

// An over-the-air update is bundled on the Mac that publishes it, and EXPO_PUBLIC_SITE_URL
// (where the app sends the session and every held host link) is inlined into the bundle.
// A value left over from local testing, in the shell or a gitignored mobile/.env* file,
// would point every installed app at the wrong server (security re-check, 2026-11-26).
// The publish command builds the bundle with the live address pinned, checks it, and
// only then publishes that exact folder.
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((f) => {
    const p = `${dir}/${f}`
    return statSync(join(ROOT, p)).isDirectory() ? sources(p) : /\.(ts|tsx)$/.test(p) ? [p] : []
  })
}
// Everything that ends up in the app's bundle: its own code, and the src/lib modules it
// shares with the site (the list app-shared-modules.test.ts keeps).
const SHARED = [...read('test/unit/app-shared-modules.test.ts').match(/const SHARED = \[([^\]]+)\]/)![1].matchAll(/'([^']+)'/g)].map(
  (m) => `src/lib/${m[1]}`,
)
const APP_SOURCES = [...sources('mobile/app'), ...sources('mobile/src'), ...SHARED]

describe('the pinned address', () => {
  it('is the live www host, the same default the app itself falls back to', () => {
    expect(PRODUCTION_SITE_URL).toBe('https://www.yourparties.com')
    expect(read('mobile/src/config.ts')).toContain(`process.env.EXPO_PUBLIC_SITE_URL ?? '${PRODUCTION_SITE_URL}'`)
  })

  it('replaces whatever the shell held and switches .env files off, leaving the rest alone', () => {
    const env = bundleEnv({ PATH: '/usr/bin', EXPO_PUBLIC_SITE_URL: 'http://192.168.1.20:3142', EXPO_TOKEN: 't' })
    expect(env).toEqual({
      PATH: '/usr/bin',
      EXPO_PUBLIC_SITE_URL: PRODUCTION_SITE_URL,
      EXPO_TOKEN: 't',
      EXPO_NO_DOTENV: '1',
    })
  })

  it('is the only public value the app reads, so a bundle built without hosted variables lacks nothing', () => {
    // The update is bundled here, not by eas-cli, so variables hosted in the EAS project
    // are not applied. If the app starts reading another EXPO_PUBLIC_* value, set it in
    // bundleEnv (scripts/publish-app-update-core.mjs) and add it here.
    const names = new Set<string>()
    for (const file of APP_SOURCES) {
      for (const m of read(file).matchAll(/process\.env\.(EXPO_PUBLIC_[A-Z0-9_]+)/g)) names.add(m[1])
    }
    expect([...names]).toEqual(['EXPO_PUBLIC_SITE_URL'])
  })

  it('is written in the app code in one place only, so finding it in a bundle means the default survived', () => {
    // bundleProblems looks for the address in the bundle. Another literal elsewhere
    // (comments are stripped, so they don't count) would let a wrong bundle pass.
    const inCode = APP_SOURCES.flatMap((file) =>
      read(file)
        .split('\n')
        .filter((line) => line.includes(PRODUCTION_SITE_URL) && !line.trim().startsWith('//'))
        .map(() => file),
    )
    expect(inCode).toEqual(['mobile/src/config.ts'])
  })
})

describe('reading a local settings file', () => {
  it('finds the address however the line is written', () => {
    expect(siteUrlIn('EXPO_PUBLIC_SITE_URL=http://127.0.0.1:3000\n')).toBe('http://127.0.0.1:3000')
    expect(siteUrlIn('# local\nFOO=1\nexport EXPO_PUBLIC_SITE_URL="http://10.0.2.2:3000"  \n')).toBe('http://10.0.2.2:3000')
    expect(siteUrlIn("  EXPO_PUBLIC_SITE_URL = 'http://192.168.1.20:3142' # my Mac\r\n")).toBe('http://192.168.1.20:3142')
  })
  it('takes the last one, as the loader does, and ignores comments and other names', () => {
    expect(siteUrlIn('EXPO_PUBLIC_SITE_URL=http://a\nEXPO_PUBLIC_SITE_URL=http://b\n')).toBe('http://b')
    expect(siteUrlIn('# EXPO_PUBLIC_SITE_URL=http://a\nNOT_EXPO_PUBLIC_SITE_URL=http://c\n')).toBeNull()
    expect(siteUrlIn('')).toBeNull()
  })
})

describe('what is reported and kept out', () => {
  it('names each leftover value and where it came from', () => {
    expect(
      straySiteUrls({
        shell: 'http://192.168.1.20:3142',
        files: [
          { name: '.env.local', text: 'EXPO_PUBLIC_SITE_URL=http://127.0.0.1:3000\n' },
          { name: '.env', text: 'OTHER=1\n' },
        ],
      }),
    ).toEqual([
      { where: 'this shell', value: 'http://192.168.1.20:3142' },
      { where: 'mobile/.env.local', value: 'http://127.0.0.1:3000' },
    ])
  })
  it('is empty when nothing is set, or everything already says the live site', () => {
    expect(straySiteUrls({ shell: undefined, files: [] })).toEqual([])
    expect(
      straySiteUrls({
        shell: 'https://www.yourparties.com/',
        files: [{ name: '.env.production', text: 'EXPO_PUBLIC_SITE_URL=https://www.yourparties.com\n' }],
      }),
    ).toEqual([])
  })
})

describe('the command line', () => {
  it('needs a message', () => {
    expect(() => parseArgs([])).toThrow(/--message/)
    expect(() => parseArgs(['--message'])).toThrow(/--message/)
    expect(() => parseArgs(['--message', '   '])).toThrow(/--message/)
    expect(parseArgs(['--message', 'Fix the date picker'])).toEqual({
      mode: 'publish',
      message: 'Fix the date picker',
      dryRun: false,
    })
    expect(parseArgs(['-m', 'Fix', '--dry-run'])).toEqual({ mode: 'publish', message: 'Fix', dryRun: true })
  })

  it('a forgotten message never turns a dry run into a real publish', () => {
    // `--message --dry-run` used to read "--dry-run" as the message and publish for real.
    expect(() => parseArgs(['--message', '--dry-run'])).toThrow(/--message needs a value/)
    expect(() => parseArgs(['-m', '-x'])).toThrow(/--message needs a value/)
    expect(() => parseArgs(['--dry-run', '--message'])).toThrow(/--message needs a value/)
  })

  it('does one job per run: a publish flag beside a CI mode is refused, not silently dropped', () => {
    expect(() => parseArgs(['--rehearse', 'dist-x', '--message', 'Fix picker'])).toThrow(/on its own/)
    expect(() => parseArgs(['--verify-bundle', 'dist', '--dry-run'])).toThrow(/on its own/)
    expect(() => parseArgs(['--verify-bundle', 'dist', '--rehearse', 'dist-x'])).toThrow(/on its own/)
    expect(() => parseArgs(['--message', 'x', '--forbid', 'y'])).toThrow(/--forbid goes with/)
    expect(() => parseArgs(['--message', 'x', '--expect-leftovers', '2'])).toThrow(/--expect-leftovers goes with/)
    expect(() => parseArgs(['--rehearse', 'dist-x', '--forbid', 'y'])).toThrow(/--forbid goes with/)
  })

  it("honours npm's own --dry-run, which npm keeps for itself when it comes before the --", () => {
    // `npm run app:update --dry-run -- --message "x"`: the script never sees the flag.
    expect(parseArgs(['--message', 'x'], { npmDryRun: true })).toEqual({ mode: 'publish', message: 'x', dryRun: true })
    expect(parseArgs(['--message', 'x'], { npmDryRun: false }).mode === 'publish').toBe(true)
  })

  it('can check a bundle that is already on disk, for CI', () => {
    expect(parseArgs(['--verify-bundle', 'dist', '--forbid', '192.168.77.77'])).toEqual({
      mode: 'verify',
      dir: 'dist',
      forbid: ['192.168.77.77'],
    })
    expect(parseArgs(['--verify-bundle', 'dist'])).toEqual({ mode: 'verify', dir: 'dist', forbid: [] })
    expect(() => parseArgs(['--verify-bundle'])).toThrow(/--verify-bundle needs a value/)
  })

  it('can rehearse everything but git and the publish, for CI, and say how many leftovers it must find', () => {
    expect(parseArgs(['--rehearse', 'dist-rehearsal'])).toEqual({
      mode: 'rehearse',
      dir: 'dist-rehearsal',
      expectLeftovers: null,
    })
    expect(parseArgs(['--rehearse', 'd', '--expect-leftovers', '2'])).toEqual({ mode: 'rehearse', dir: 'd', expectLeftovers: 2 })
    expect(() => parseArgs(['--rehearse'])).toThrow(/--rehearse needs a value/)
    expect(() => parseArgs(['--rehearse', 'd', '--expect-leftovers', 'two'])).toThrow(/whole number/)
    // An empty CI variable must not become "expect none".
    expect(() => parseArgs(['--rehearse', 'd', '--expect-leftovers', ''])).toThrow(/whole number/)
  })

  it('can check the native fingerprint on its own, for CI', () => {
    expect(parseArgs(['--check-fingerprint'])).toEqual({ mode: 'fingerprint' })
    expect(() => parseArgs(['--check-fingerprint', '--message', 'x'])).toThrow(/on its own/)
    expect(() => parseArgs(['--check-fingerprint', '--forbid', 'x'])).toThrow(/no other option/)
  })

  it('refuses what it does not know, so a typo cannot publish by accident', () => {
    expect(() => parseArgs(['--message', 'x', '--channel', 'preview'])).toThrow(/--channel/)
    expect(() => parseArgs(['--message', 'x', '--dryrun'])).toThrow(/--dryrun/)
  })
})

describe('what is handed to the tools', () => {
  it('the bundle is built the way eas-cli builds one for an update, both platforms, cache cleared', () => {
    expect(exportArgs('dist')).toEqual([
      'expo',
      'export',
      '--output-dir',
      'dist',
      '--dump-sourcemap',
      '--dump-assetmap',
      '--platform',
      'ios',
      '--platform',
      'android',
      '--clear',
    ])
  })

  it('eas-cli publishes the folder that was checked: production channel and environment, never its own bundle', () => {
    // --skip-bundler: if eas-cli bundled, it would lay the EAS project's hosted variables
    // over this machine's environment, after any check. --environment is required from SDK 55.
    expect(easUpdateArgs('Fix the date picker', 'dist')).toEqual([
      'eas-cli',
      'update',
      '--channel',
      'production',
      '--environment',
      'production',
      '--skip-bundler',
      '--input-dir',
      'dist',
      '--message',
      'Fix the date picker',
    ])
  })
})

describe('a rehearsal build empties its folder first, so the folder must be a throwaway one', () => {
  it('allows a dist folder directly inside mobile/', () => {
    for (const ok of ['dist', 'dist-rehearsal', 'dist_2', 'dist.tmp']) expect(rehearsalDirProblem(ok), ok).toBeNull()
  })
  it('refuses anything else: the app itself, a parent, a nested or outside path', () => {
    for (const bad of ['', '.', '..', 'src', 'app', '../dist', 'dist/x', 'src/dist', '../../scripts', 'node_modules']) {
      expect(rehearsalDirProblem(bad), bad).toMatch(/must be a "dist…" folder/)
    }
  })
})

describe('an update only reaches apps with the same native fingerprint', () => {
  const recorded = JSON.parse(read('scripts/app-fingerprint.json')) as {
    ios: string
    android: string
    mobilePackageJsonScripts: Record<string, string>
    mobileGitignoreSha256: string
  }

  it('the store builds’ fingerprints are on record, one per platform', () => {
    expect(recorded.ios).toMatch(/^[0-9a-f]{40}$/)
    expect(recorded.android).toMatch(/^[0-9a-f]{40}$/)
  })

  it('passes when this checkout’s fingerprints are the store builds’', () => {
    expect(fingerprintProblems(recorded, { ios: recorded.ios, android: recorded.android })).toEqual([])
  })

  it('refuses when one differs or cannot be worked out, and says what to do', () => {
    const moved = fingerprintProblems(recorded, { ios: recorded.ios, android: 'c3f2c067cad8636a1554eb3d43a7f03807206618' })
    expect(moved).toHaveLength(2)
    expect(moved[0]).toMatch(/android fingerprint is c3f2c067cad8.*no installed app would take this update/)
    expect(moved[1]).toMatch(/scripts in mobile\/package\.json or mobile\/\.gitignore/)
    const unknown = fingerprintProblems(recorded, { ios: null, android: recorded.android })
    expect(unknown).toHaveLength(1)
    expect(unknown[0]).toMatch(/ios fingerprint could not be worked out/)
  })

  it('a slip in the record is reported as that, not as a change to the app', () => {
    const actual = { ios: recorded.ios, android: recorded.android }
    const missing = fingerprintProblems({ ios: recorded.ios }, actual)
    expect(missing).toEqual(['There is no android fingerprint on record in scripts/app-fingerprint.json (it should be 40 hex characters).'])
    expect(fingerprintProblems({ ...recorded, android: 'dc5d410cb8ca' }, actual)[0]).toMatch(/no android fingerprint on record/)
  })

  // The fingerprint itself can only be computed with the app's packages installed
  // (mobile.yml does that, and it is not a required check). These two files are the
  // inputs that look harmless and are not: #167 added one npm script and one ignore
  // line, and updates from main would have reached no installed app. They are pinned
  // here, in a required check. Change them only with a new store build, then record its
  // fingerprints and these values in scripts/app-fingerprint.json.
  it('the scripts in mobile/package.json are exactly the ones the store builds were made with, in the same order', () => {
    // Compared as written, not key by key: the fingerprint hashes them as text, so a
    // reorder counts as a change.
    expect(JSON.stringify(JSON.parse(read('mobile/package.json')).scripts)).toBe(JSON.stringify(recorded.mobilePackageJsonScripts))
  })
  it('mobile/.gitignore is byte for byte the one the store builds were made with', () => {
    const sha = createHash('sha256').update(readFileSync(join(ROOT, 'mobile/.gitignore'))).digest('hex')
    expect(sha).toBe(recorded.mobileGitignoreSha256)
  })
})

describe('where an update may be published from', () => {
  const sha = 'a'.repeat(40)
  it('a clean copy of exactly what is on main', () => {
    expect(gitProblems({ status: '', head: sha, originMain: sha })).toEqual([])
  })
  it('not with uncommitted changes', () => {
    const problems = gitProblems({ status: ' M mobile/src/config.ts\n?? mobile/x.ts\n', head: sha, originMain: sha })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/uncommitted/)
  })
  it('not from a commit that is not the tip of main', () => {
    const problems = gitProblems({ status: '', head: 'b'.repeat(40), originMain: sha })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/main/)
  })
})

describe('checking what was bundled', () => {
  const file = (name: string, text: string) => ({ name, bytes: Buffer.from(`\u0000\u0001${text}\u0002`, 'latin1') })
  const good = (platform: string) => file(`${platform}/entry-abc.hbc`, '…https://www.yourparties.com…auth/app-complete')
  const bad = (platform: string) => file(`${platform}/entry-abc.hbc`, '…http://192.168.1.20:3142…auth/app-complete')

  it('passes when iOS and Android both carry the live address', () => {
    expect(bundleProblems([good('ios'), good('android')], [])).toEqual([])
  })
  it('fails a platform that does not: another address was inlined and the default folded away', () => {
    const problems = bundleProblems([good('ios'), bad('android')], [])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/android/)
    expect(problems[0]).toMatch(/www\.yourparties\.com/)
  })
  it('fails when a platform is missing, or there is nothing at all', () => {
    expect(bundleProblems([good('ios')], [])).toEqual(['There is no android bundle to check.'])
    expect(bundleProblems([], [])).toHaveLength(2)
  })
  it('a platform split into several files needs the address in one of them, not all', () => {
    const chunk = file('ios/chunk-def.hbc', 'no address in this chunk')
    expect(bundleProblems([good('ios'), chunk, good('android')], [])).toEqual([])
  })
  it('fails on a value it was told to look for, in any file', () => {
    const chunk = file('ios/chunk-def.hbc', 'left over: 192.168.77.77')
    const problems = bundleProblems([good('ios'), chunk, good('android')], ['192.168.77.77'])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/^ios\/chunk-def\.hbc contains "192\.168\.77\.77", a test address found on this machine/)
  })
})

describe('the documented way to publish is the guarded one', () => {
  it('the command is in the ROOT package.json, never the app’s (whose scripts are in the fingerprint)', () => {
    expect(JSON.parse(read('package.json')).scripts['app:update']).toBe('node scripts/publish-app-update.mjs')
    expect(Object.keys(JSON.parse(read('mobile/package.json')).scripts)).not.toContain('update:production')
  })
  it('mobile/CLAUDE.md names it, and no longer the bare command', () => {
    const notes = read('mobile/CLAUDE.md')
    expect(notes).toContain('npm run app:update -- --message')
    expect(notes).not.toContain('npm run update:production')
    expect(notes).not.toMatch(/Publish with `npx eas-cli update/)
  })
  it('the script checks the fingerprint before it builds anything', () => {
    const script = read('scripts/publish-app-update.mjs')
    const fingerprint = script.indexOf('const wrongFingerprint = checkFingerprint()')
    const build = script.indexOf('buildAndCheck(join(MOBILE, DIST))')
    expect(fingerprint).toBeGreaterThan(0)
    expect(build).toBeGreaterThan(fingerprint)
  })
  it('the script checks the bundle BEFORE it publishes, and publishes with the checked arguments', () => {
    const script = read('scripts/publish-app-update.mjs')
    const check = script.indexOf('buildAndCheck(join(MOBILE, DIST))')
    const publish = script.indexOf('spawnSync(command[0]')
    expect(check).toBeGreaterThan(0)
    expect(publish).toBeGreaterThan(check)
    expect(script).toContain("['npx', ...easUpdateArgs(args.message, DIST)]")
    // Fingerprinted, built and published in the same pinned environment.
    expect(script.match(/env: bundleEnv\(process\.env\)/g)).toHaveLength(3)
    // The app's own tools come from mobile/node_modules: npx must never fetch a stand-in.
    expect(script).toContain("spawnSync('npx', ['--no', 'expo-updates', 'fingerprint:generate'")
    expect(script).toContain("spawnSync('npx', ['--no', ...exportArgs(dir)]")
  })
  it('CI rehearses it on every app change: an address planted in the shell and in a file must be found and kept out', () => {
    const workflow = read('.github/workflows/mobile.yml')
    expect(workflow).toContain('node ../scripts/publish-app-update.mjs --verify-bundle dist')
    expect(workflow).toMatch(
      /EXPO_PUBLIC_SITE_URL=http:\/\/[0-9.]+:\d+ node \.\.\/scripts\/publish-app-update\.mjs --rehearse \S+ --expect-leftovers 2/,
    )
    expect(workflow).toMatch(/printf 'EXPO_PUBLIC_SITE_URL=http:\/\/[0-9.]+:\d+\\n' > \.env\.local/)
    // The script lives outside mobile/, so the workflow must also run when it changes.
    expect(workflow).toContain("- 'scripts/publish-app-update*'")
    expect(workflow).toContain("- 'scripts/app-fingerprint.json'")
    expect(workflow).toContain('node ../scripts/publish-app-update.mjs --check-fingerprint')
    // And the check must be shown to FAIL on a real bundle built the old way.
    expect(workflow).toMatch(/if node \.\.\/scripts\/publish-app-update\.mjs --verify-bundle dist-unpinned; then\s+echo "::error::/)
  })
  it('the app checks run for every src/lib module the app bundles', () => {
    const workflow = read('.github/workflows/mobile.yml')
    for (const file of SHARED) expect(workflow, file).toContain(`- '${file}'`)
  })
})
