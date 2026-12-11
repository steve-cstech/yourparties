import { describe, it, expect, afterEach, vi } from 'vitest'
import type { Report } from '../helpers/monitoring'

// getSignedInHost is resolveSession's cookie adapter. During a database outage
// resolveSession throws; the adapter must swallow that into "signed out" (today's
// web behaviour) and report it, never crash a page render. The outage is one
// failing table behind the fault injector (test/helpers/faulty-client.ts).

const h = vi.hoisted(() => ({ jar: new Map<string, string>(), reports: [] as Report[] }))

vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))

vi.mock('@/lib/monitoring', async (orig) => (await import('../helpers/monitoring')).capturing(h.reports, orig))

vi.mock('@/lib/supabase-server', () => import('../helpers/faulty-server-mock'))

import { disarm, faults } from '../helpers/faulty-client'
import { getSignedInHost, SESSION_COOKIE } from '@/lib/host-session'
import { consumeLoginToken, createLoginToken, createSession } from '@/lib/host-auth'

const dbDescribe = process.env.SUPABASE_SECRET_KEY ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

dbDescribe('getSignedInHost during an outage', () => {
  afterEach(() => disarm())

  it('answers null and reports, instead of throwing into the render', async () => {
    const res = await consumeLoginToken(await createLoginToken(`host${rnd()}@example.com`, null))
    h.jar.set(SESSION_COOKIE, await createSession(res!.host.id))
    expect((await getSignedInHost())?.id).toBe(res!.host.id)

    faults.table = 'host_sessions'
    await expect(getSignedInHost()).resolves.toBeNull()
    expect(h.reports.at(-1)).toMatchObject({ area: 'session', throttle: 'session:resolve' })
  })
})
