import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The sign-in email budget both doors share (src/lib/signin-limits.ts), on the
// in-memory limiter (no Redis in tests; failClosed only bites in production).
const h = vi.hoisted(() => ({ jar: new Map<string, string>(), ip: '198.51.100.1' }))
vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))

import {
  signInEmailRefusalFor,
  signInRefusalMessage,
  signInRetryAfterSeconds,
  SIGNIN_ACCOUNT_DAY,
  SIGNIN_GLOBAL_DAY,
  SIGNIN_PER_ADDRESS_HOUR,
  SIGNIN_PER_ADDRESS_PER_IP_HOUR,
  SIGNIN_PER_IP_DAY,
} from '@/lib/signin-limits'

// The account lookup is passed in, so these run with no database.
const NEW = async () => false
const ACCOUNT = async () => true
// The rule answers null (send it) or which limit refused; most tests only ask yes or no.
const signInEmailAllowedFor = async (email: string, isAccount: () => Promise<boolean>) =>
  (await signInEmailRefusalFor(email, isAccount)) === null
const signInEmailAllowed = (email: string) => signInEmailAllowedFor(email, NEW)
const accountSignIn = (email: string) => signInEmailAllowedFor(email, ACCOUNT)

let n = 0
const fresh = (prefix: string) => `${prefix}-${++n}@example.com`
let ipN = 1
// Valid, distinct IPv4 keys however many are needed (ipKey maps garbage to 'unknown').
const freshIp = () => {
  const i = ipN++
  return (h.ip = `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`)
}

describe('sign-in email budget', () => {
  beforeEach(() => {
    freshIp()
  })

  it('one network cannot lock someone out of email sign-in on its own', async () => {
    const victim = fresh('victim')
    for (let i = 0; i < SIGNIN_PER_ADDRESS_PER_IP_HOUR; i++) expect(await signInEmailAllowed(victim)).toBe(true)
    expect(await signInEmailAllowed(victim)).toBe(false)
    // The victim, on their own network, still gets their link.
    freshIp()
    expect(await signInEmailAllowed(victim)).toBe(true)
  })

  it('one inbox gets at most the per-address ceiling, however many networks ask', async () => {
    const victim = fresh('inbox')
    let sent = 0
    for (let net = 0; net < 5; net++) {
      freshIp()
      for (let i = 0; i < SIGNIN_PER_ADDRESS_PER_IP_HOUR; i++) if (await signInEmailAllowed(victim)) sent++
    }
    expect(sent).toBe(SIGNIN_PER_ADDRESS_HOUR)
  })

  it('one network can mail only so many addresses a day', async () => {
    for (let i = 0; i < SIGNIN_PER_IP_DAY; i++) expect(await signInEmailAllowed(fresh('spread'))).toBe(true)
    expect(await signInEmailAllowed(fresh('spread'))).toBe(false)
  })

  it('one network alone cannot use up the overall daily budget', () => {
    // At most 5 a day per network, so locking everyone out of email sign-in takes
    // at least six networks, not one caller over a few hours.
    expect(SIGNIN_PER_IP_DAY).toBeLessThanOrEqual(5)
    expect(Math.ceil(SIGNIN_GLOBAL_DAY / SIGNIN_PER_IP_DAY)).toBeGreaterThanOrEqual(6)
  })

  it('there is an overall daily cap across every network', async () => {
    let sent = 0
    // Fresh networks and addresses until the overall cap refuses (the earlier tests
    // in this file spent some of it already).
    for (let i = 0; i < SIGNIN_GLOBAL_DAY + 5; i++) {
      freshIp()
      if (await signInEmailAllowed(fresh('bulk'))) sent++
    }
    expect(sent).toBeLessThanOrEqual(SIGNIN_GLOBAL_DAY)
    // A brand-new network and address: only the overall cap can refuse it.
    freshIp()
    expect(await signInEmailAllowed(fresh('after'))).toBe(false)
  })

  it('the daily cap stays low while there are few real users (bots mailed strangers, Nov 2026)', () => {
    expect(SIGNIN_GLOBAL_DAY).toBeLessThanOrEqual(30)
  })

  it('spending the new-address pool never locks out hosts who already have an account', async () => {
    // Spend whatever is left of the new-address pool (other tests may have used some).
    for (let i = 0; i < SIGNIN_GLOBAL_DAY; i++) {
      freshIp()
      await signInEmailAllowed(fresh('stranger'))
    }
    freshIp()
    expect(await signInEmailAllowed(fresh('stranger'))).toBe(false)
    freshIp()
    expect(await accountSignIn(fresh('host'))).toBe(true)
  })

  it("one address can't drain the account pool by asking for its own links all day", () => {
    // There's no per-address daily share on purpose (anyone knowing a host's address
    // could spend it and lock them out for the day), so the hourly per-address limit
    // must keep one address's whole day under the pool.
    expect(SIGNIN_PER_ADDRESS_HOUR * 24).toBeLessThan(SIGNIN_ACCOUNT_DAY)
  })

  it("a caller's own limits still apply to an account's address", async () => {
    freshIp()
    const host = fresh('own')
    for (let i = 0; i < SIGNIN_PER_ADDRESS_PER_IP_HOUR; i++) expect(await accountSignIn(host)).toBe(true)
    expect(await accountSignIn(host)).toBe(false)
  })

  it('accounts have their own daily cap, and spending it leaves the new-address pool alone', async () => {
    // The tests above spent some of it already.
    let sent = 0
    for (let i = 0; i < SIGNIN_ACCOUNT_DAY + 5; i++) {
      freshIp()
      if (await accountSignIn(fresh('host'))) sent++
    }
    expect(sent).toBeLessThanOrEqual(SIGNIN_ACCOUNT_DAY)
    freshIp()
    expect(await accountSignIn(fresh('host-after'))).toBe(false)
  })

  it('a caller over their own limit costs no account lookup', async () => {
    let lookups = 0
    const counted = async () => {
      lookups++
      return true
    }
    for (let i = 0; i < SIGNIN_PER_IP_DAY; i++) await signInEmailAllowedFor(fresh('look'), counted)
    const before = lookups
    expect(await signInEmailAllowedFor(fresh('look'), counted)).toBe(false)
    expect(lookups).toBe(before)
  })
})

describe('the web sign-in form', () => {
  it('checks a posted host link before spending anyone’s email budget', async () => {
    // A forged link must spend nothing and can't reveal which pool an address uses.
    const { readFileSync } = await import('node:fs')
    const src = readFileSync('src/actions/account.ts', 'utf8')
    const body = src.slice(src.indexOf('export async function requestSignIn'))
    const verify = body.indexOf('verifyHostBySlug(')
    const budget = body.indexOf('signInEmailRefusal(')
    expect(verify).toBeGreaterThan(0)
    expect(budget).toBeGreaterThan(verify)
  })
})

describe('what a refusal says', () => {
  beforeEach(() => {
    freshIp()
  })

  it('names the hour when the per-address limit refused, the day when a daily one did', async () => {
    const victim = fresh('hourly')
    for (let i = 0; i < SIGNIN_PER_ADDRESS_HOUR; i++) {
      freshIp()
      await signInEmailRefusalFor(victim, NEW)
    }
    freshIp()
    expect(await signInEmailRefusalFor(victim, NEW)).toBe('hour')

    freshIp()
    for (let i = 0; i < SIGNIN_PER_IP_DAY; i++) await signInEmailRefusalFor(fresh('daily'), ACCOUNT)
    expect(await signInEmailRefusalFor(fresh('daily'), ACCOUNT)).toBe('day')
  })

  it('tells the person when to come back, and never "in a minute"', () => {
    expect(signInRefusalMessage('hour')).toBe('Too many sign-in emails for now. Try again in an hour.')
    expect(signInRefusalMessage('day')).toBe('Too many sign-in emails today. Try again tomorrow.')
  })

  it('the retry hint runs to when the limit clears: the top of the hour, or midnight UTC', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(Date.parse('2026-11-26T16:20:00Z'))
      expect(signInRetryAfterSeconds('hour')).toBe(40 * 60)
      expect(signInRetryAfterSeconds('day')).toBe(7 * 3600 + 40 * 60)
      // Never zero, even on the boundary itself.
      vi.setSystemTime(Date.parse('2026-11-27T00:00:00Z'))
      expect(signInRetryAfterSeconds('hour')).toBe(3600)
      expect(signInRetryAfterSeconds('day')).toBe(86400)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('when the limiter itself is down', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('says so, and never "come back tomorrow": the caller has sent nothing', async () => {
    // In production these limits refuse without Redis (failClosed); the test runner has none.
    vi.stubEnv('VERCEL_ENV', 'production')
    freshIp()
    expect(await signInEmailRefusalFor(fresh('outage'), ACCOUNT)).toBe('unavailable')
    expect(signInRefusalMessage('unavailable')).toBe("We can't send sign-in emails right now. Try again in a few minutes.")
    expect(signInRetryAfterSeconds('unavailable')).toBe(60)
  })
})

describe('both doors use the same wording', () => {
  it('the web action and the app route take their refusal text from signin-limits', async () => {
    const { readFileSync } = await import('node:fs')
    const action = readFileSync('src/actions/account.ts', 'utf8')
    const route = readFileSync('src/app/api/app/v1/auth/email/request/route.ts', 'utf8')
    for (const src of [action, route]) {
      expect(src).toContain('signInEmailRefusal(')
      expect(src).toContain('signInRefusalMessage(')
    }
    // The app's hint was a fixed 15 minutes under limits that clear hourly or daily.
    expect(route).toContain('signInRetryAfterSeconds(')
    expect(route).not.toMatch(/tooManyRequests\(15 \* 60\)/)
  })
})

