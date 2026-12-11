import { describe, it, expect, vi, afterEach } from 'vitest'
import type { Report } from '../helpers/monitoring'

// GET /api/app/v1/config carries the store links so an old build already in the
// wild can be pointed at the store without a release; null while the env is unset.
// appRoute's catch-all report is throttled, so an outage can't burn the Sentry quota.

const h = vi.hoisted(() => ({ reports: [] as Report[] }))
vi.mock('@/lib/monitoring', async (orig) => (await import('../helpers/monitoring')).capturing(h.reports, orig))

import { GET } from '@/app/api/app/v1/config/route'
import { appRoute } from '@/lib/app-api'

const req = () => new Request('http://localhost/api/app/v1/config', { headers: { 'x-forwarded-for': '203.0.113.' + Math.floor(Math.random() * 250) } })

describe('GET /api/app/v1/config', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('serves null store links while the env is unset', async () => {
    vi.stubEnv('APP_STORE_URL_IOS', '')
    vi.stubEnv('APP_STORE_URL_ANDROID', '')
    const body = await (await GET(req(), {})).json()
    expect(body.minAppVersion).toMatch(/^\d+\.\d+\.\d+$/)
    expect(body.storeUrls).toEqual({ ios: null, android: null })
  })

  it('serves the store links from env', async () => {
    vi.stubEnv('APP_STORE_URL_IOS', 'https://apps.apple.com/app/id123')
    vi.stubEnv('APP_STORE_URL_ANDROID', 'https://play.google.com/store/apps/details?id=com.yourparties.app')
    const body = await (await GET(req(), {})).json()
    expect(body.storeUrls).toEqual({
      ios: 'https://apps.apple.com/app/id123',
      android: 'https://play.google.com/store/apps/details?id=com.yourparties.app',
    })
  })
})

describe('appRoute', () => {
  it('throttles the report of an unexpected error', async () => {
    const route = appRoute(async () => {
      throw new Error('boom')
    })
    const res = await route(req(), {})
    expect(res.status).toBe(500)
    expect(h.reports.at(-1)?.throttle).toBe('app-api:unexpected')
  })
})
