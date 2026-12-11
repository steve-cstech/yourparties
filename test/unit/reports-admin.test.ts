import { describe, it, expect, afterEach } from 'vitest'
import { verifyTurnstile, TURNSTILE_VERIFY_URL } from '@/lib/turnstile'
import { metricRows, type AdminMetrics } from '@/lib/metrics'
import {
  reportInput,
  resolveReportInput,
  takeDownInput,
  REPORT_REASON_KEYS,
  REPORT_STATUS_KEYS,
} from '@/lib/validation'
import { adminEmails, isAdminEmail, adminFromHost } from '@/lib/admin'
import { REPORT_REASONS } from '@/lib/reports'

// A valid v4 UUID (version digit 4, variant digit 8), like gen_random_uuid() makes:
// zod 4's .uuid() enforces RFC 9562, so the all-ones placeholder no longer parses.
const UUID = '11111111-1111-4111-8111-111111111111'

// verifyTurnstile takes an injectable fetch, so the verification logic is testable
// without touching Cloudflare (and without a secret key in the runner).
describe('verifyTurnstile', () => {
  const ok = async (_url: unknown, _init?: unknown) =>
    new Response(JSON.stringify({ success: true }), { status: 200 })

  it('verifies a good token', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'test-secret'
    try {
      expect(await verifyTurnstile('tok', '1.2.3.4', ok as unknown as typeof fetch)).toEqual({
        success: true,
        errorCodes: [],
      })
    } finally {
      delete process.env.TURNSTILE_SECRET_KEY
    }
  })

  it('fails closed on a Cloudflare rejection', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'test-secret'
    const reject = async () =>
      new Response(JSON.stringify({ success: false, 'error-codes': ['bad-token'] }), { status: 200 })
    try {
      expect(await verifyTurnstile('tok', '1.2.3.4', reject as unknown as typeof fetch)).toEqual({
        success: false,
        errorCodes: ['bad-token'],
      })
    } finally {
      delete process.env.TURNSTILE_SECRET_KEY
    }
  })

  it('fails closed on a network error or non-200', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'test-secret'
    const boom = async () => {
      throw new Error('offline')
    }
    const teapot = async () => new Response('teapot', { status: 418 })
    try {
      expect((await verifyTurnstile('tok', '1.2.3.4', boom as unknown as typeof fetch)).success).toBe(false)
      expect((await verifyTurnstile('tok', '1.2.3.4', teapot as unknown as typeof fetch)).success).toBe(false)
    } finally {
      delete process.env.TURNSTILE_SECRET_KEY
    }
  })

  it('refuses to verify without a configured secret, and posts to Cloudflare', async () => {
    delete process.env.TURNSTILE_SECRET_KEY
    expect((await verifyTurnstile('tok', '1.2.3.4', ok as unknown as typeof fetch)).success).toBe(false)
    expect((await verifyTurnstile(null, '1.2.3.4', ok as unknown as typeof fetch)).success).toBe(false)
    expect(TURNSTILE_VERIFY_URL).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify')
  })
})

describe('report + admin validation', () => {
  it('accepts a minimal report and every reason', () => {
    for (const reason of REPORT_REASON_KEYS) {
      expect(reportInput.safeParse({ slug: 'abc123def4', reason }).success).toBe(true)
    }
  })
  it('rejects an unknown reason or missing/oversized slug', () => {
    expect(reportInput.safeParse({ slug: 'abc123def4', reason: 'nope' }).success).toBe(false)
    expect(reportInput.safeParse({ reason: 'spam' }).success).toBe(false) // slug required
    expect(reportInput.safeParse({ slug: 'x'.repeat(41), reason: 'spam' }).success).toBe(false)
    // '../etc' passes the shape check and that's fine: the slug is only ever used in
    // an equality lookup against parties.guest_slug, so traversal matches nothing.
  })
  it('caps detail at 1000 chars but allows it to be absent', () => {
    expect(reportInput.safeParse({ slug: 'abc123def4', reason: 'other', detail: 'x'.repeat(1000) }).success).toBe(true)
    expect(reportInput.safeParse({ slug: 'abc123def4', reason: 'other', detail: 'x'.repeat(1001) }).success).toBe(false)
    expect(reportInput.safeParse({ slug: 'abc123def4', reason: 'other', detail: '' }).success).toBe(true)
  })
  it('resolve requires a uuid and a closed status', () => {
    expect(resolveReportInput.safeParse({ report_id: UUID, status: 'dismissed' }).success).toBe(true)
    expect(resolveReportInput.safeParse({ report_id: UUID, status: 'open' }).success).toBe(false)
    expect(resolveReportInput.safeParse({ report_id: 'not-a-uuid', status: 'dismissed' }).success).toBe(false)
    expect(resolveReportInput.safeParse({ report_id: UUID }).success).toBe(false)
  })
  it('takedown requires a uuid and a confirm string', () => {
    expect(takeDownInput.safeParse({ party_id: UUID, confirm: 'DELETE' }).success).toBe(true)
    expect(takeDownInput.safeParse({ party_id: UUID, confirm: 'delete' }).success).toBe(true) // trimmed later, case-checked in the action
    expect(takeDownInput.safeParse({ party_id: 'x', confirm: 'DELETE' }).success).toBe(false)
  })
  it('zod reason keys match the DB CHECK and the lib list', () => {
    expect([...REPORT_REASON_KEYS]).toEqual([...REPORT_REASONS])
    expect([...REPORT_STATUS_KEYS]).toEqual(['open', 'actioned', 'dismissed'])
  })
})

describe('adminEmails (fail-closed allowlist)', () => {
  const KEY = 'ADMIN_EMAILS'
  afterEach(() => delete process.env[KEY])

  it('nobody is admin without the env var', () => {
    delete process.env[KEY]
    expect(adminEmails()).toEqual([])
    expect(isAdminEmail('founder@example.com')).toBe(false)
    expect(isAdminEmail(null)).toBe(false)
  })
  it('allowlists are case-insensitive on both sides', () => {
    process.env[KEY] = 'Founder@Example.com, OTHER@example.com'
    expect(adminEmails()).toEqual(['founder@example.com', 'other@example.com'])
    expect(isAdminEmail('FOUNDER@example.com')).toBe(true)
    expect(isAdminEmail('other@example.com ')).toBe(true)
    expect(isAdminEmail('founder@example.org')).toBe(false)
  })
  it('ignores empty segments from trailing commas', () => {
    process.env[KEY] = 'founder@example.com,,'
    expect(adminEmails()).toEqual(['founder@example.com'])
  })
})

describe('adminFromHost (session AND allowlist, never either alone)', () => {
  const KEY = 'ADMIN_EMAILS'
  const host = { id: 'host-1', email: 'founder@example.com' } as const
  afterEach(() => delete process.env[KEY])

  it('admits a signed-in host whose email is allowlisted', () => {
    process.env[KEY] = 'founder@example.com'
    expect(adminFromHost({ ...host })).toEqual({ id: 'host-1', email: 'founder@example.com' })
  })
  it('rejects a signed-in host whose email is NOT allowlisted', () => {
    process.env[KEY] = 'someone-else@example.com'
    expect(adminFromHost({ ...host })).toBeNull()
  })
  it('rejects every host when the allowlist is empty (fail-closed)', () => {
    delete process.env[KEY]
    expect(adminFromHost({ ...host })).toBeNull()
  })
  it('rejects no session at all, whatever the allowlist', () => {
    process.env[KEY] = 'founder@example.com'
    expect(adminFromHost(null)).toBeNull()
  })
  it('matches the allowlist case-insensitively', () => {
    process.env[KEY] = 'FOUNDER@Example.COM'
    expect(adminFromHost({ ...host })).toEqual({ id: 'host-1', email: 'founder@example.com' })
  })
})

describe('metricRows', () => {
  const base: AdminMetrics = {
    viewers: 100,
    converters: 15,
    conversion_pct: 15,
    parties_created: 30,
    guests_per_party: 9,
    participants: 60,
    participation_pct: 60,
    k_factor: 0.6,
    second_gen: 2,
    open_reports: 1,
    repeat_host_pct: 12.5,
    host_again_sent: 4,
    host_again_converted: 1,
    agent_parties: 3,
    agent_viewers: 20,
    agent_converters: 2,
    agent_conversion_pct: 10,
    app_parties: 2,
    app_viewers: 5,
    app_converters: 1,
    app_conversion_pct: 20,
    human_conversion_pct: 16.3,
  }

  it('renders every metric with its target, and flags pass/fail', () => {
    const rows = metricRows(base)
    expect(rows.map((r) => r.key)).toEqual([
      'conversion_pct',
      'guests_per_party',
      'participation_pct',
      'k_factor',
      'second_gen',
      'parties_created',
      'viewers',
      'converters',
      'repeat_host_pct',
      'host_again_sent',
      'host_again_converted',
      'agent_parties',
      'agent_conversion_pct',
      'app_parties',
      'app_conversion_pct',
      'human_conversion_pct',
    ])
    expect(rows.slice(0, 5).every((r) => r.onTarget === true)).toBe(true)
    expect(rows.slice(5).every((r) => r.onTarget === null)).toBe(true)
    expect(rows[0]).toMatchObject({ label: 'Guest→host conversion', target: '≥ 10%', display: '15%' })
    expect(rows.find((r) => r.key === 'repeat_host_pct')?.display).toBe('12.5%')
    expect(rows.find((r) => r.key === 'agent_conversion_pct')?.display).toBe('10% of 20')
    expect(rows.find((r) => r.key === 'human_conversion_pct')?.display).toBe('16.3% of 75')
    expect(rows.find((r) => r.key === 'app_conversion_pct')?.display).toBe('20% of 5')
  })
  it('marks sub-target values as below', () => {
    const rows = metricRows({
      ...base,
      conversion_pct: 5,
      guests_per_party: 3,
      participation_pct: 20,
      k_factor: 0.1,
      second_gen: 0,
    })
    expect(rows.slice(0, 5).every((r) => r.onTarget === false)).toBe(true)
    expect(rows[0].display).toBe('5%')
  })
  it('keeps informational counts unflagged', () => {
    const rows = metricRows({ ...base, parties_created: 0, viewers: 0, converters: 0 })
    expect(rows.slice(5).every((r) => r.onTarget === null)).toBe(true)
  })
})
