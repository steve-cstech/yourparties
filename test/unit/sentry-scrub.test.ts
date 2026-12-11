import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import * as Sentry from '@sentry/nextjs'
import { redactCapabilities, scrubEvent, SENTRY_PRIVACY_OPTIONS } from '@/lib/sentry-scrub'

// Error reports must not carry capabilities: the host link (URL and yp_host_
// cookie), a guest's yp_g_ identity, a session, an emailed token. The SDK's own
// defaults collect all of those, so this pins our settings and checks a real capture.

const HOST_TOKEN = 'k'.repeat(20) + 'HOSTLINK' + 'q'.repeat(15)
const GUEST_TOKEN = 'ab'.repeat(16)

describe('redactCapabilities', () => {
  it.each([
    [`/p/abc/host/${HOST_TOKEN}`, '/p/abc/host/[redacted]'],
    [`https://yourparties.app/created/${HOST_TOKEN}`, 'https://yourparties.app/created/[redacted]'],
    ['/email/confirm?k=rsvp&t=secret', '/email/confirm?[redacted]'],
    [`cookie yp_host_1=${HOST_TOKEN}; yp_g_abc=${GUEST_TOKEN}`, 'cookie yp_host_1=[redacted]; yp_g_abc=[redacted]'],
    [`Authorization: Bearer ${HOST_TOKEN}`, 'Authorization: Bearer [redacted]'],
  ])('%s', (input, out) => {
    expect(redactCapabilities(input)).toBe(out)
  })

  // The URL is the requester's: a long path of slashes with no '?' must not backtrack
  // quadratically (the old pattern took ~400 ms on 16,000 slashes).
  it('stays linear on a long run of slashes', () => {
    const s = '/'.repeat(200_000)
    const start = performance.now()
    expect(redactCapabilities(s)).toBe(s)
    expect(performance.now() - start).toBeLessThan(100)
  })

  it('leaves Next route placeholders in stack frame paths alone', () => {
    for (const path of [
      '/var/task/.next/server/app/p/[slug]/host/[hostToken]/page.js',
      'webpack://_N_E/src/app/created/[hostToken]/page.tsx',
    ]) {
      expect(redactCapabilities(path)).toBe(path)
    }
    // A real token that merely contains a bracket later on is still redacted.
    expect(redactCapabilities(`/p/abc/host/${HOST_TOKEN}[x]`)).toBe('/p/abc/host/[redacted]')
  })

  it('leaves the session dashboard and guest page paths alone', () => {
    expect(redactCapabilities('/p/abc/host')).toBe('/p/abc/host')
    expect(redactCapabilities('/p/abc')).toBe('/p/abc')
  })
})

describe('scrubEvent', () => {
  it('drops request cookies, headers, query, body and the user, and redacts the URL', () => {
    const out = scrubEvent({
      message: `failed on /p/abc/host/${HOST_TOKEN}`,
      request: {
        url: `https://yourparties.app/p/abc/host/${HOST_TOKEN}`,
        method: 'POST',
        cookies: { yp_session: HOST_TOKEN },
        headers: { cookie: `yp_g_abc=${GUEST_TOKEN}` },
        query_string: 't=secret',
        data: { host_token: HOST_TOKEN },
      },
      user: { ip_address: '198.51.100.7' },
      breadcrumbs: [{ data: { url: `/created/${HOST_TOKEN}` } }],
    })
    expect(out).toEqual({
      message: 'failed on /p/abc/host/[redacted]',
      request: { url: 'https://yourparties.app/p/abc/host/[redacted]', method: 'POST' },
      breadcrumbs: [{ data: { url: '/created/[redacted]' } }],
    })
  })
})

describe('Sentry options', () => {
  it('instrumentation.ts passes the privacy options to Sentry.init', () => {
    const src = readFileSync(new URL('../../src/instrumentation.ts', import.meta.url), 'utf8')
    expect(src).toMatch(/Sentry\.init\(\{[\s\S]*\.\.\.SENTRY_PRIVACY_OPTIONS[\s\S]*\}\)/)
  })

  // A real capture through the installed SDK (one init per process: the SDK does not
  // re-initialise cleanly), with the request a crashing host dashboard render hands
  // to onRequestError.
  it('a captured request error carries no host link, cookie, header or IP', async () => {
    const sent: string[] = []
    Sentry.init({
      dsn: 'https://public@o0.ingest.sentry.io/0',
      tracesSampleRate: 0,
      defaultIntegrations: false,
      integrations: [Sentry.requestDataIntegration()],
      transport: () => ({
        send: async (envelope: unknown) => {
          sent.push(JSON.stringify(envelope))
          return {}
        },
        flush: async () => true,
      }),
      ...SENTRY_PRIVACY_OPTIONS,
    })
    Sentry.captureRequestError(
      new Error('database hiccup'),
      {
        path: `/p/abc/host/${HOST_TOKEN}?from=x`,
        method: 'GET',
        headers: {
          cookie: `yp_host_1=${HOST_TOKEN}; yp_g_abc=${GUEST_TOKEN}`,
          'x-host-token': HOST_TOKEN,
          'x-forwarded-for': '198.51.100.7',
        },
      },
      { routerKind: 'App Router', routePath: '/p/[slug]/host/[hostToken]', routeType: 'render' },
    )
    await Sentry.flush(2000)
    const out = sent.join('\n')

    expect(out).toContain('database hiccup')
    // The request was attached (its URL always is), and reached Sentry redacted.
    expect(out).toContain('/p/abc/host/[redacted]')
    expect(out).not.toContain(HOST_TOKEN)
    expect(out).not.toContain(GUEST_TOKEN)
    expect(out).not.toContain('198.51.100.7')

    // Every collection switch the SDK version resolves is off. A switch added by an
    // upgrade defaults to on, and shows up here until it is turned off too.
    const resolved = Sentry.getClient()?.getDataCollectionOptions()
    expect(resolved).toBeDefined()
    const leaves: [string, unknown][] = []
    const walk = (o: unknown, path: string) => {
      if (o && typeof o === 'object' && !Array.isArray(o)) {
        for (const [k, v] of Object.entries(o)) walk(v, path ? `${path}.${k}` : k)
      } else leaves.push([path, o])
    }
    walk(resolved, '')
    const on = leaves.filter(
      ([path, v]) => path !== 'frameContextLines' && v !== false && !(Array.isArray(v) && v.length === 0),
    )
    expect(on).toEqual([])
  })
})
