// Universal links (iOS) and App Links (Android) for the native app: the contents
// of /.well-known/apple-app-site-association and /.well-known/assetlinks.json.
//
// On iOS, as on Android (the intent filters in mobile/app.json), the app opens
// its two sign-in returns (the emailed link and the OAuth result), host links
// (/p/*/host/*) and /created/*. Everything else stays on the web, including the
// session dashboard (/p/<slug>/host, no token). Guest surfaces above all: the
// guest cookie lives in the browser, so nothing else under /p/:slug — its report
// page, its OG image or calendar.ics — may ever match.
//
// The identifiers come from the developer accounts, so they're read from env.
// While any is unset or malformed, iosAppLinksFromEnv / androidAppLinksFromEnv
// return null and the route answers 404: an association file naming the wrong
// app is worse than none.
//
// Pure: no I/O and no imports, so the unit tests build both files directly.

// AASA `components` patterns. `*` matches zero or more characters and crosses
// `/`; `?*` requires at least one. (Apple's CDN caches this file and devices
// re-fetch it on install or update, so a change here reaches existing installs
// lazily — hours to a day.)
export const AASA_COMPONENTS = [
  { '/': '/auth/app-verify', comment: 'Email sign-in for the app' },
  { '/': '/auth/app-complete', comment: 'Google and Apple sign-in, back to the app' },
  // The `/` after `host` is what leaves the session dashboard (/p/<slug>/host) on the web.
  { '/': '/p/*/host/*', comment: 'Host links: the party dashboard in the app' },
  { '/': '/created/*', comment: "A new party's host link, to its share screen in the app" },
] as const

export interface IosAppLinks {
  teamId: string
  bundleId: string
}

export interface AndroidAppLinks {
  packageName: string
  // The Play App Signing certificate first, then the upload key.
  sha256Fingerprints: string[]
}

export function appleAppSiteAssociation({ teamId, bundleId }: IosAppLinks) {
  return {
    applinks: {
      details: [{ appIDs: [`${teamId}.${bundleId}`], components: AASA_COMPONENTS }],
    },
  }
}

export function assetLinks({ packageName, sha256Fingerprints }: AndroidAppLinks) {
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: packageName,
        sha256_cert_fingerprints: sha256Fingerprints,
      },
    },
  ]
}

const TEAM_ID = /^[A-Z0-9]{10}$/
const APP_ID = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)+$/
const SHA256 = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/

type Env = Record<string, string | undefined>

/** iOS identifiers from env, or null while any is unset or malformed. */
export function iosAppLinksFromEnv(env: Env): IosAppLinks | null {
  const teamId = env.APPLE_TEAM_ID?.trim() ?? ''
  const bundleId = env.APPLE_BUNDLE_ID?.trim() ?? ''
  if (!TEAM_ID.test(teamId) || !APP_ID.test(bundleId)) return null
  return { teamId, bundleId }
}

/**
 * Android identifiers from env, or null while any is unset or malformed.
 * ANDROID_CERT_SHA256 is comma-separated, colon-separated hex (as Play Console
 * shows it); case is normalised to upper.
 */
export function androidAppLinksFromEnv(env: Env): AndroidAppLinks | null {
  const packageName = env.ANDROID_PACKAGE_NAME?.trim() ?? ''
  const sha256Fingerprints = (env.ANDROID_CERT_SHA256 ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
  if (!APP_ID.test(packageName) || sha256Fingerprints.length === 0) return null
  if (!sha256Fingerprints.every((f) => SHA256.test(f))) return null
  return { packageName, sha256Fingerprints }
}
