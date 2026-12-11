import { describe, it, expect } from 'vitest'
import {
  AASA_COMPONENTS,
  androidAppLinksFromEnv,
  appleAppSiteAssociation,
  assetLinks,
  iosAppLinksFromEnv,
} from '@/lib/app-links'
import { GET as aasaRoute } from '@/app/.well-known/apple-app-site-association/route'
import { GET as assetLinksRoute } from '@/app/.well-known/assetlinks.json/route'

const FP_A = Array.from({ length: 32 }, (_, i) => (i * 7).toString(16).padStart(2, '0').slice(-2)).join(':')
const FP_B = 'AB:'.repeat(31) + 'CD'

// Apple's matching for AASA `components`: `*` is zero or more characters (and
// crosses `/`), `?` is exactly one. Used to check the patterns cover host links
// and never a guest surface.
function aasaMatches(pattern: string, path: string): boolean {
  const re = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${re}$`).test(path)
}
const opensApp = (path: string) => AASA_COMPONENTS.some((c) => aasaMatches(c['/'], path))

describe('apple-app-site-association', () => {
  it('names the app, the two sign-in returns, host links and /created', () => {
    expect(appleAppSiteAssociation({ teamId: 'ABCDE12345', bundleId: 'com.yourparties.app' })).toEqual({
      applinks: {
        details: [
          {
            appIDs: ['ABCDE12345.com.yourparties.app'],
            components: [
              { '/': '/auth/app-verify', comment: 'Email sign-in for the app' },
              { '/': '/auth/app-complete', comment: 'Google and Apple sign-in, back to the app' },
              { '/': '/p/*/host/*', comment: 'Host links: the party dashboard in the app' },
              { '/': '/created/*', comment: "A new party's host link, to its share screen in the app" },
            ],
          },
        ],
      },
    })
  })

  // Guest pages carry the guest cookie and the session dashboard is a web page:
  // the only thing under /p/ the app may claim is a host link with its token.
  it('claims nothing else under /p/', () => {
    const underP = AASA_COMPONENTS.map((c) => c['/']).filter((p) => p.startsWith('/p/'))
    expect(underP).toEqual(['/p/*/host/*'])
  })

  it('opens the sign-in returns, host links and /created in the app', () => {
    for (const path of [
      '/auth/app-verify',
      '/auth/app-complete',
      '/p/sunny-bbq-x7/host/' + 'a'.repeat(43),
      '/created/' + 'a'.repeat(43),
    ]) {
      expect(opensApp(path), path).toBe(true)
    }
  })

  it('leaves every guest surface, the session dashboard and the rest of the site on the web', () => {
    for (const path of [
      '/p/sunny-bbq-x7',
      '/p/sunny-bbq-x7/',
      '/p/sunny-bbq-x7/report',
      '/p/sunny-bbq-x7/calendar.ics',
      '/p/sunny-bbq-x7/opengraph-image',
      '/p/sunny-bbq-x7/host',
      '/create',
      '/created',
      '/parties',
      '/signin',
      '/auth/verify',
      '/',
    ]) {
      expect(opensApp(path), path).toBe(false)
    }
  })

  it('reads the team and bundle IDs from env, and refuses missing or malformed ones', () => {
    expect(iosAppLinksFromEnv({ APPLE_TEAM_ID: 'ABCDE12345', APPLE_BUNDLE_ID: 'com.yourparties.app' })).toEqual({
      teamId: 'ABCDE12345',
      bundleId: 'com.yourparties.app',
    })
    expect(iosAppLinksFromEnv({})).toBeNull()
    expect(iosAppLinksFromEnv({ APPLE_TEAM_ID: 'ABCDE12345' })).toBeNull()
    expect(iosAppLinksFromEnv({ APPLE_BUNDLE_ID: 'com.yourparties.app' })).toBeNull()
    expect(iosAppLinksFromEnv({ APPLE_TEAM_ID: 'short', APPLE_BUNDLE_ID: 'com.yourparties.app' })).toBeNull()
    expect(iosAppLinksFromEnv({ APPLE_TEAM_ID: 'ABCDE12345', APPLE_BUNDLE_ID: 'nodots' })).toBeNull()
  })
})

describe('assetlinks.json', () => {
  it('delegates URL handling to the package, Play signing key first', () => {
    expect(assetLinks({ packageName: 'com.yourparties.app', sha256Fingerprints: [FP_B, FP_A] })).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.yourparties.app',
          sha256_cert_fingerprints: [FP_B, FP_A],
        },
      },
    ])
  })

  it('reads the package and fingerprints from env, upper-casing them', () => {
    expect(
      androidAppLinksFromEnv({ ANDROID_PACKAGE_NAME: 'com.yourparties.app', ANDROID_CERT_SHA256: ` ${FP_B} , ${FP_A}` }),
    ).toEqual({ packageName: 'com.yourparties.app', sha256Fingerprints: [FP_B, FP_A.toUpperCase()] })
  })

  it('refuses a missing package, no fingerprints, or a malformed one', () => {
    expect(androidAppLinksFromEnv({})).toBeNull()
    expect(androidAppLinksFromEnv({ ANDROID_CERT_SHA256: FP_B })).toBeNull()
    expect(androidAppLinksFromEnv({ ANDROID_PACKAGE_NAME: 'com.yourparties.app' })).toBeNull()
    expect(
      androidAppLinksFromEnv({ ANDROID_PACKAGE_NAME: 'com.yourparties.app', ANDROID_CERT_SHA256: `${FP_B},nope` }),
    ).toBeNull()
    expect(
      androidAppLinksFromEnv({ ANDROID_PACKAGE_NAME: 'com.yourparties.app', ANDROID_CERT_SHA256: FP_B.replace(/:/g, '') }),
    ).toBeNull()
  })
})

describe('the .well-known routes', () => {
  const withEnv = async (vars: Record<string, string | undefined>, fn: () => Promise<void>) => {
    const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]))
    Object.assign(process.env, vars)
    for (const [k, v] of Object.entries(vars)) if (v === undefined) delete process.env[k]
    try {
      await fn()
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  }

  it('404 while the identifiers are unset', async () => {
    await withEnv(
      { APPLE_TEAM_ID: undefined, APPLE_BUNDLE_ID: undefined, ANDROID_PACKAGE_NAME: undefined, ANDROID_CERT_SHA256: undefined },
      async () => {
        expect(aasaRoute().status).toBe(404)
        expect(assetLinksRoute().status).toBe(404)
      },
    )
  })

  it('serve JSON, with no redirect, once configured', async () => {
    await withEnv(
      {
        APPLE_TEAM_ID: 'ABCDE12345',
        APPLE_BUNDLE_ID: 'com.yourparties.app',
        ANDROID_PACKAGE_NAME: 'com.yourparties.app',
        ANDROID_CERT_SHA256: FP_B,
      },
      async () => {
        const aasa = aasaRoute()
        expect(aasa.status).toBe(200)
        expect(aasa.headers.get('content-type')).toMatch(/^application\/json/)
        expect((await aasa.json()).applinks.details[0].appIDs).toEqual(['ABCDE12345.com.yourparties.app'])

        const links = assetLinksRoute()
        expect(links.status).toBe(200)
        expect(links.headers.get('content-type')).toMatch(/^application\/json/)
        expect((await links.json())[0].target.sha256_cert_fingerprints).toEqual([FP_B])
      },
    )
  })
})
