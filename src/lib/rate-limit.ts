import 'server-only'
import { headers } from 'next/headers'
import { Redis } from '@upstash/redis'
import { reportError } from './monitoring'

// The one definition of "production" for abuse controls: the build guard in
// next.config.mjs, failClosed below and the required-secret checks all use it.
// Preview deployments and local dev are NOT production, so a preview without Redis
// keeps working on the in-memory limiter rather than refusing every email-bearing
// action.
export function isProd(): boolean {
  return process.env.VERCEL_ENV === 'production'
}

// The Redis REST credentials, or null when none are configured. Accepts either the
// UPSTASH_REDIS_REST_* names (Upstash console, .env.local) or the KV_REST_API_*
// names set by the Vercel Marketplace Redis integration — the same Upstash REST API
// behind both. Reading the integration's own variables (not copies) matters: it
// rotates its token, and copies would silently go stale.
//
// Chosen as a PAIR, and an empty string counts as unset: `UPSTASH_REDIS_REST_URL=`
// left blank in an env file must fall through to KV_*, not block it (which `??`
// did), and a half-set Upstash pair must never be mixed with a KV token. The single
// source of truth for sharedRedis() and the build guard
// (which inlines the same rule because next.config.mjs can't import TypeScript).
export function redisEnv(): { url: string; token: string } | null {
  const pairs: [string | undefined, string | undefined][] = [
    [process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_TOKEN],
    [process.env.KV_REST_API_URL, process.env.KV_REST_API_TOKEN],
  ]
  for (const [url, token] of pairs) if (url && token) return { url, token }
  return null
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
const HEXTET = /^[0-9a-f]{1,4}$/

// Expand an IPv6 address into its 8 hextets, or null if it doesn't parse. A
// trailing embedded IPv4 (::ffff:1.2.3.4) counts as the last two hextets.
function ipv6Hextets(addr: string): string[] | null {
  let s = addr.toLowerCase()
  let tail: string[] = []
  const lastColon = s.lastIndexOf(':')
  const maybeV4 = s.slice(lastColon + 1)
  if (maybeV4.includes('.')) {
    if (!IPV4.test(maybeV4)) return null
    const o = maybeV4.split('.').map(Number)
    tail = [((o[0] << 8) | o[1]).toString(16), ((o[2] << 8) | o[3]).toString(16)]
    s = s.slice(0, lastColon + 1) + '0' // placeholder, replaced below
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const split = (h: string) => (h === '' ? [] : h.split(':'))
  const head = split(halves[0])
  const rest = halves.length === 2 ? split(halves[1]) : []
  if (tail.length) {
    // Drop the placeholder hextet the embedded IPv4 occupied.
    if (halves.length === 2 && rest.length) rest.pop()
    else head.pop()
  }
  const given = head.length + rest.length + tail.length
  if (halves.length === 1 ? given !== 8 : given > 7) return null
  const groups = [...head, ...Array(8 - given).fill('0'), ...rest, ...tail]
  if (!groups.every((g) => HEXTET.test(g))) return null
  return groups.map((g) => parseInt(g, 16).toString(16))
}

/**
 * The rate-limit key for a client address. Pure, so it's unit-tested.
 *
 * IPv6 is keyed per /64: one ISP customer is routinely handed a whole /64 and can
 * rotate through it freely, so keying per /128 would give a single attacker
 * effectively unlimited budget. IPv4-mapped IPv6 (::ffff:a.b.c.d) is folded back to
 * plain IPv4 so the same client can't hold two buckets. Ports, brackets and zone ids
 * are stripped; anything unparseable shares the one 'unknown' bucket.
 */
export function ipKey(raw: string | null | undefined): string {
  let s = (raw ?? '').trim()
  if (!s) return 'unknown'
  const bracketed = s.match(/^\[([^\]]+)\](?::\d+)?$/)
  if (bracketed) s = bracketed[1]
  else if (/^[\d.]+:\d+$/.test(s)) s = s.slice(0, s.lastIndexOf(':')) // IPv4 with a port
  s = s.replace(/%.*$/, '') // zone id (fe80::1%eth0)
  if (IPV4.test(s)) return s
  const hextets = ipv6Hextets(s)
  if (!hextets) return 'unknown'
  if (hextets.slice(0, 5).every((h) => h === '0') && hextets[5] === 'ffff') {
    const n = (h: string) => parseInt(h, 16)
    return [n(hextets[6]) >> 8, n(hextets[6]) & 255, n(hextets[7]) >> 8, n(hextets[7]) & 255].join('.')
  }
  return `${hextets.slice(0, 4).join(':')}::/64`
}

// The caller's rate-limit key (see ipKey). The first x-forwarded-for hop is
// trustworthy on Vercel, which overwrites that header rather than appending to a
// client-supplied one.
export async function clientIp(): Promise<string> {
  const h = await headers()
  const xff = h.get('x-forwarded-for')
  return ipKey(xff?.split(',')[0] || h.get('x-real-ip'))
}

// Shared Upstash client, or null when Redis isn't configured (local dev). One
// quick retry only: these checks sit in front of user actions, and a Redis
// outage must degrade to the in-memory limiter, not stall the request.
let redisClient: Redis | null = null
export function sharedRedis(): Redis | null {
  const env = redisEnv()
  if (!env) return null
  return (redisClient ??= new Redis({ ...env, retry: { retries: 1, backoff: () => 50 } }))
}

// Fixed-window counter: returns the hit count for the current window.
export async function incrWindow(redis: Redis, key: string, windowSec: number): Promise<number> {
  const bucket = `${key}:${Math.floor(Date.now() / 1000 / windowSec)}`
  const n = await redis.incr(bucket)
  if (n === 1) await redis.expire(bucket, windowSec)
  return n
}

// Seconds until the current fixed window ends, for a Retry-After header. incrWindow's
// buckets are aligned to multiples of the window, so this is exact with Redis; the
// in-memory fallback slides, so there it's an estimate.
export function secondsUntilWindowEnd(windowMs: number): number {
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000))
  return Math.max(1, windowSec - (Math.floor(Date.now() / 1000) % windowSec))
}

// In-memory sliding window. Per serverless instance and reset on cold start, so
// it is only a speed bump — the fallback when Redis is absent or erroring.
const buckets = new Map<string, number[]>()
export function memoryRateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now()
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs)
  if (hits.length >= max) {
    buckets.set(key, hits)
    return false
  }
  hits.push(now)
  buckets.set(key, hits)
  return true
}

export interface RateLimitOptions {
  // Refuse (rather than fall back to the per-instance memory limiter) when Redis is
  // absent or erroring in production. For limits that gate SENDING EMAIL, where a
  // limiter that resets per serverless instance is no limit at all. Outside
  // production it behaves like the default, so local dev and previews still work.
  failClosed?: boolean
}

// Returns true if allowed, false if the limit is exceeded. Durable across
// instances when Upstash Redis is configured; otherwise in-memory. By default a
// Redis blip degrades to the in-memory limiter so ordinary guest actions survive
// it; pass { failClosed: true } for limits that guard something costly.
export async function rateLimit(
  key: string,
  max: number,
  windowMs: number,
  opts: RateLimitOptions = {},
): Promise<boolean> {
  return (await rateLimitVerdict(key, max, windowMs, opts)) === 'ok'
}

/**
 * rateLimit, for a caller that words its refusal: 'over' is the caller past the limit,
 * 'unavailable' is a failClosed limit refusing because Redis is absent or erroring in
 * production. The caller has done nothing wrong then, and "come back when the window
 * clears" would be a lie.
 */
export type RateLimitVerdict = 'ok' | 'over' | 'unavailable'
export async function rateLimitVerdict(
  key: string,
  max: number,
  windowMs: number,
  opts: RateLimitOptions = {},
): Promise<RateLimitVerdict> {
  const refuse = opts.failClosed && isProd()
  const inMemory = (): RateLimitVerdict => (memoryRateLimit(key, max, windowMs) ? 'ok' : 'over')
  const redis = sharedRedis()
  if (!redis) return refuse ? 'unavailable' : inMemory()
  try {
    const windowSec = Math.max(1, Math.ceil(windowMs / 1000))
    return (await incrWindow(redis, `rl:${key}`, windowSec)) <= max ? 'ok' : 'over'
  } catch (err) {
    reportError(
      'rate-limit',
      refuse ? 'Redis unavailable (failing closed)' : 'Redis unavailable, falling back to in-memory',
      { err, extra: { failClosed: refuse }, throttle: 'rate-limit:redis' },
    )
    return refuse ? 'unavailable' : inMemory()
  }
}

// Read-only peek at the current window's hit count, WITHOUT consuming a hit. Used to
// decide whether to escalate (e.g. showing a CAPTCHA on creation) — the counting
// limiter must not be the thing that decides, or merely rendering the page would
// spend the caller's budget.
//
// Returns 0 when nothing is recorded. A Redis error also returns 0 (fail open):
// this only ever decides whether to show an extra challenge, so an outage should
// behave like "no abuse detected" rather than locking everyone out.
export const TOO_MANY_REQUESTS = 'Too many requests. Give it a second and try again.'

/**
 * The per-IP gate a public guest action opens with: null when the caller is within
 * `max` per window, else the refusal to return as the action's result.
 */
export async function perIpLimit(
  prefix: string,
  max: number,
  windowMs: number,
  opts?: RateLimitOptions,
): Promise<{ ok: false; error: string } | null> {
  const allowed = await rateLimit(`${prefix}:${await clientIp()}`, max, windowMs, opts)
  return allowed ? null : { ok: false, error: TOO_MANY_REQUESTS }
}

export async function rateLimitCount(key: string, windowMs: number): Promise<number> {
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000))
  const redis = sharedRedis()
  if (!redis) {
    const now = Date.now()
    return (buckets.get(key) ?? []).filter((t) => now - t < windowMs).length
  }
  try {
    const bucket = `rl:${key}:${Math.floor(Date.now() / 1000 / windowSec)}`
    const n = await redis.get<number | string>(bucket)
    return Number(n ?? 0) || 0
  } catch {
    return 0
  }
}
