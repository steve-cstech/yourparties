import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { memoryRateLimit, rateLimit, rateLimitVerdict, sharedRedis, redisEnv, ipKey, isProd, secondsUntilWindowEnd } from '@/lib/rate-limit'

describe('memoryRateLimit', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
  })
  afterEach(() => vi.useRealTimers())

  it('allows up to max within the window, then blocks', () => {
    for (let i = 0; i < 3; i++) expect(memoryRateLimit('k1', 3, 1000)).toBe(true)
    expect(memoryRateLimit('k1', 3, 1000)).toBe(false)
  })

  it('resets after the window elapses', () => {
    expect(memoryRateLimit('k2', 1, 1000)).toBe(true)
    expect(memoryRateLimit('k2', 1, 1000)).toBe(false)
    vi.setSystemTime(1001)
    expect(memoryRateLimit('k2', 1, 1000)).toBe(true)
  })

  it('tracks keys independently', () => {
    expect(memoryRateLimit('a', 1, 1000)).toBe(true)
    expect(memoryRateLimit('b', 1, 1000)).toBe(true) // different key, not blocked
    expect(memoryRateLimit('a', 1, 1000)).toBe(false)
  })
})

// Every Redis name pair blanked, so nothing ambient in .env.local can leak in.
function noRedis() {
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
  vi.stubEnv('KV_REST_API_URL', '')
  vi.stubEnv('KV_REST_API_TOKEN', '')
}

describe('secondsUntilWindowEnd', () => {
  afterEach(() => vi.useRealTimers())

  it('counts down to the next window boundary, as incrWindow buckets them', () => {
    vi.useFakeTimers()
    vi.setSystemTime(3600_000 * 10 + 1_000) // 1s into an hour window
    expect(secondsUntilWindowEnd(3600_000)).toBe(3599)
    vi.setSystemTime(3600_000 * 11 - 500) // the last half-second
    expect(secondsUntilWindowEnd(3600_000)).toBe(1)
    vi.setSystemTime(86_400_000 * 3) // exactly on a day boundary: a whole window left
    expect(secondsUntilWindowEnd(86_400_000)).toBe(86_400)
  })
})

describe('rateLimit without Redis', () => {
  beforeEach(noRedis)
  afterEach(() => vi.unstubAllEnvs())

  it('has no shared client', () => {
    expect(sharedRedis()).toBeNull()
  })

  it('falls back to the in-memory limiter', async () => {
    expect(await rateLimit('nr1', 1, 60_000)).toBe(true)
    expect(await rateLimit('nr1', 1, 60_000)).toBe(false)
  })

  it('needs BOTH Redis vars before using Redis', () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://x.upstash.io')
    expect(sharedRedis()).toBeNull()
  })
})

describe('redisEnv', () => {
  beforeEach(noRedis)
  afterEach(() => vi.unstubAllEnvs())

  it('is null with nothing configured', () => {
    expect(redisEnv()).toBeNull()
  })

  it('prefers the UPSTASH pair', () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://u.upstash.io')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'utok')
    vi.stubEnv('KV_REST_API_URL', 'https://kv.upstash.io')
    vi.stubEnv('KV_REST_API_TOKEN', 'kvtok')
    expect(redisEnv()).toEqual({ url: 'https://u.upstash.io', token: 'utok' })
  })

  it('falls through EMPTY UPSTASH vars to the KV pair (?? used to block this)', () => {
    vi.stubEnv('KV_REST_API_URL', 'https://kv.upstash.io')
    vi.stubEnv('KV_REST_API_TOKEN', 'kvtok')
    expect(redisEnv()).toEqual({ url: 'https://kv.upstash.io', token: 'kvtok' })
  })

  it('never mixes a half-set UPSTASH pair with a KV token', () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://u.upstash.io')
    vi.stubEnv('KV_REST_API_URL', 'https://kv.upstash.io')
    vi.stubEnv('KV_REST_API_TOKEN', 'kvtok')
    expect(redisEnv()).toEqual({ url: 'https://kv.upstash.io', token: 'kvtok' })
  })
})

describe('rateLimit failClosed', () => {
  beforeEach(noRedis)
  afterEach(() => vi.unstubAllEnvs())

  it('refuses in production when Redis is absent', async () => {
    vi.stubEnv('VERCEL_ENV', 'production')
    expect(isProd()).toBe(true)
    expect(await rateLimit('fc1', 100, 60_000, { failClosed: true })).toBe(false)
  })

  it('leaves the default (fail-open to memory) unchanged in production', async () => {
    vi.stubEnv('VERCEL_ENV', 'production')
    expect(await rateLimit('fc2', 1, 60_000)).toBe(true)
    expect(await rateLimit('fc2', 1, 60_000)).toBe(false)
  })

  it('falls back to memory outside production (preview and local dev)', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    expect(isProd()).toBe(false)
    expect(await rateLimit('fc3', 1, 60_000, { failClosed: true })).toBe(true)
    expect(await rateLimit('fc3', 1, 60_000, { failClosed: true })).toBe(false)
  })

  it('tells an outage apart from the caller going over, for callers that word the refusal', async () => {
    vi.stubEnv('VERCEL_ENV', 'production')
    expect(await rateLimitVerdict('fc4', 100, 60_000, { failClosed: true })).toBe('unavailable')
    vi.stubEnv('VERCEL_ENV', 'preview')
    expect(await rateLimitVerdict('fc5', 1, 60_000, { failClosed: true })).toBe('ok')
    expect(await rateLimitVerdict('fc5', 1, 60_000, { failClosed: true })).toBe('over')
  })
})

describe('ipKey', () => {
  it('keeps a plain IPv4', () => {
    expect(ipKey('203.0.113.7')).toBe('203.0.113.7')
    expect(ipKey('  203.0.113.7 ')).toBe('203.0.113.7')
  })

  it('strips an IPv4 port', () => {
    expect(ipKey('203.0.113.7:51234')).toBe('203.0.113.7')
  })

  it('keys IPv6 by its /64', () => {
    expect(ipKey('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64')
    // Two addresses in the same /64 share one bucket.
    expect(ipKey('2001:db8:1:2:ffff:ffff:ffff:ffff')).toBe(ipKey('2001:db8:1:2::1'))
    expect(ipKey('2001:db8:1:3::1')).not.toBe(ipKey('2001:db8:1:2::1'))
  })

  it('expands ::-compressed IPv6 and normalises case and leading zeros', () => {
    expect(ipKey('2001:DB8::1')).toBe('2001:db8:0:0::/64')
    expect(ipKey('2001:0db8:0000:0001::')).toBe('2001:db8:0:1::/64')
    expect(ipKey('::1')).toBe('0:0:0:0::/64')
  })

  it('folds IPv4-mapped IPv6 back to IPv4', () => {
    expect(ipKey('::ffff:203.0.113.7')).toBe('203.0.113.7')
    expect(ipKey('::FFFF:cb00:7107')).toBe('203.0.113.7')
    expect(ipKey('[::ffff:203.0.113.7]:443')).toBe('203.0.113.7')
  })

  it('strips brackets, ports and zone ids', () => {
    expect(ipKey('[2001:db8:1:2::9]:8443')).toBe('2001:db8:1:2::/64')
    expect(ipKey('[2001:db8:1:2::9]')).toBe('2001:db8:1:2::/64')
    expect(ipKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
  })

  it("maps garbage to 'unknown'", () => {
    for (const bad of ['', '   ', null, undefined, 'local', 'not-an-ip', '256.1.1.1', '1.2.3', '1::2::3', '1:2:3:4:5:6:7:8:9', 'gggg::1', '::ffff:999.1.1.1']) {
      expect(ipKey(bad)).toBe('unknown')
    }
  })
})
