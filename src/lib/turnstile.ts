// Cloudflare Turnstile, used on party creation ONLY when the rate limiter says an IP
// is behaving like an abuser (see the gate in src/actions/create-party.ts). A normal
// host never sees it: the widget is only rendered once the soft threshold is crossed.
//
// No keys configured => disabled, and creation is unguarded beyond the rate limit.
// That's the local-dev and pre-launch state, and it fails open deliberately: a
// missing CAPTCHA key must not block every host from creating a party.
import 'server-only'
import { rateLimitCount } from './rate-limit'

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'

/**
 * Party creations per IP per hour before we ask for a CAPTCHA. Well under the hard
 * limit (CREATE_PER_IP_HOUR): a real host creating a second or third party never
 * sees it, while a scripted signup run trips it immediately.
 */
export const CREATE_CAPTCHA_SOFT_LIMIT = 5
/** The hard limit: party creations per IP per hour, shared by the web form and the app. */
export const CREATE_PER_IP_HOUR = 20
export const CREATE_RATE_WINDOW_MS = 60 * 60 * 1000

/** Public site key — safe to render in the browser. */
export function turnstileSiteKey(): string | null {
  return process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || null
}

export function turnstileEnabled(): boolean {
  return !!(turnstileSiteKey() && process.env.TURNSTILE_SECRET_KEY)
}

/**
 * Whether this IP has created enough parties recently to be asked for a CAPTCHA.
 *
 * Reads the counter without consuming a hit (rateLimitCount), so merely loading
 * /create doesn't spend the caller's budget — only actual creations count.
 */
export async function captchaRequiredForIp(ip: string): Promise<boolean> {
  if (!turnstileEnabled()) return false
  const used = await rateLimitCount(`create:${ip}`, CREATE_RATE_WINDOW_MS)
  return used >= CREATE_CAPTCHA_SOFT_LIMIT
}

/**
 * The same question asked AFTER this attempt spent its `create:<ip>` hit. Parallel
 * submissions all peek the same low count before any of them is counted, so twenty
 * sent at once would all skip the check; the count each one landed at closes that.
 * Strictly over the soft limit, so the attempt that brings the count up to it (whose
 * form didn't show the widget) still goes through, as captchaRequiredForIp intends.
 */
export async function captchaRequiredAfterAttempt(ip: string): Promise<boolean> {
  if (!turnstileEnabled()) return false
  const used = await rateLimitCount(`create:${ip}`, CREATE_RATE_WINDOW_MS)
  return used > CREATE_CAPTCHA_SOFT_LIMIT
}

export interface TurnstileResult {
  success: boolean
  errorCodes: string[]
}

/**
 * Verify a Turnstile response token with Cloudflare.
 *
 * Fails CLOSED on a network/parse error: this is only ever called for an IP the rate
 * limiter already suspects, so refusing on an outage costs a suspected abuser a
 * retry, whereas failing open would hand them exactly the bypass they want.
 * `fetchImpl` is injectable so the verification logic is unit-testable offline.
 */
export async function verifyTurnstile(
  token: string | null | undefined,
  ip: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TurnstileResult> {
  const secret = process.env.TURNSTILE_SECRET_KEY
  if (!secret) return { success: false, errorCodes: ['not-configured'] }
  if (!token) return { success: false, errorCodes: ['missing-input-response'] }

  try {
    const body = new URLSearchParams({ secret, response: token })
    // `ip` is a rate-limit key (see ipKey): IPv6 arrives as a /64 prefix, which is not
    // an address, so only a plain IPv4 is forwarded. remoteip is optional anyway.
    if (ip && ip !== 'unknown' && !ip.includes('/')) body.set('remoteip', ip)
    const res = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    })
    if (!res.ok) return { success: false, errorCodes: [`http-${res.status}`] }
    const data = (await res.json()) as { success?: boolean; 'error-codes'?: string[] }
    return { success: !!data.success, errorCodes: data['error-codes'] ?? [] }
  } catch {
    return { success: false, errorCodes: ['verify-failed'] }
  }
}
