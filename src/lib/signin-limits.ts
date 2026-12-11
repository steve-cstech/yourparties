import 'server-only'
import { clientIp, rateLimit, rateLimitVerdict, secondsUntilWindowEnd } from './rate-limit'
import { inboxKey } from './guest-mail'
import { reportError, reportWarning } from './monitoring'
import { supabaseServer } from './supabase-server'

// The budget for sign-in emails, shared by both doors (the web form's requestSignIn
// and the app's /auth/email/request), so they spend one cap. Sign-in mail bypasses
// sendGuestEmail's budgets on purpose (guest volume must never starve sign-in), so
// it carries its own. All failClosed: they gate SENDING EMAIL, and in production a
// per-instance memory fallback would be no cap at all.
//
// - per network (5/day): one caller can't mail strangers at volume, and can't use
//   up the overall daily budget alone: locking everyone out of email sign-in takes
//   at least six networks. A household or office shares one, which is plenty while
//   few hosts sign in.
// - per address from one network (5/h): a person's own requests.
// - per address overall (10/h): the ceiling on mail to one inbox. Split from the
//   one above so that a single network can't spend a victim's whole budget and lock
//   them out of email sign-in; it now takes two. Google/Apple sign-in still work.
//   Both per-address limits count by INBOX (inboxKey, as guest mail does): name+1@,
//   name+2@ and the dotted Gmail spellings all land in one inbox, and counted by
//   spelling each had its own allowance, so a whole day's mail could reach one person
//   in minutes. The mail still goes to the address as typed, and the account lookup
//   below still asks about the address as typed.
// - overall, in two pools, so that spending one never locks out the other:
//   - new addresses (30/day): with many networks, someone can still mail strangers
//     and damage the sending domain's reputation. Bots did exactly that in Nov 2026
//     (62 sign-in emails to 42 strangers in four days, 39% bounced) through rotating
//     networks the per-network limits can't see. 30 a day is well above real
//     first sign-ins while there are few hosts; raise it from data. When it trips,
//     a new address can't get an email link until the window clears (Google/Apple
//     sign-in still work) and monitoring hears once a day.
//   - addresses that already have an account (300/day): a host who has lost their
//     link. Anyone could use up the new-address pool with made-up addresses (six
//     networks are enough), which before this split locked every host out of email
//     sign-in for a day (Vercel Security Review, 2026-11-26). The mail only ever
//     reaches an account holder. There is deliberately no per-address DAILY share:
//     anyone who knows a host's address could spend it and lock that host out for
//     the day (finding 4); the per-address limit stays hourly. One address can take
//     at most 10 an hour, 240 a day, under 300, so draining the pool takes at
//     least two accounts of the attacker's own and some 60 networks in a day.
// Checked in that order, so a caller over their own limit spends nobody else's.
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
export const SIGNIN_PER_IP_DAY = 5
export const SIGNIN_PER_ADDRESS_PER_IP_HOUR = 5
export const SIGNIN_PER_ADDRESS_HOUR = 10
export const SIGNIN_GLOBAL_DAY = 30
export const SIGNIN_ACCOUNT_DAY = 300

/**
 * Why a sign-in email was refused: a limit that clears at the top of the hour, one that
 * clears at midnight UTC, or 'unavailable' — the limiter itself is down in production
 * (these limits are failClosed), which is no fault of the caller's.
 */
export type SignInRefusal = 'hour' | 'day' | 'unavailable'

/** null when a sign-in email may be sent to this (normalised) address, else why not. */
export async function signInEmailRefusal(email: string): Promise<SignInRefusal | null> {
  return signInEmailRefusalFor(email, () => hasAccount(email))
}

// The rule, with the account lookup passed in so tests can drive both pools. The
// lookup runs only once the caller's own limits have passed, so a caller over
// them costs no query.
export async function signInEmailRefusalFor(
  email: string,
  isAccount: () => Promise<boolean>,
): Promise<SignInRefusal | null> {
  const ip = await clientIp()
  const inbox = inboxKey(email)
  // One limit: null when within it, else the refusal — `over` if the caller is past it,
  // 'unavailable' if the limiter couldn't answer.
  const check = async (key: string, max: number, windowMs: number, over: 'hour' | 'day') => {
    const verdict = await rateLimitVerdict(key, max, windowMs, { failClosed: true })
    return verdict === 'ok' ? null : verdict === 'over' ? over : 'unavailable'
  }
  const own =
    (await check(`signin:ip-day:${ip}`, SIGNIN_PER_IP_DAY, DAY, 'day')) ??
    (await check(`signin:email-ip:${inbox}:${ip}`, SIGNIN_PER_ADDRESS_PER_IP_HOUR, HOUR, 'hour')) ??
    (await check(`signin:email:${inbox}`, SIGNIN_PER_ADDRESS_HOUR, HOUR, 'hour'))
  if (own) return own
  const pool = (await isAccount())
    ? { key: 'signin:account-day', max: SIGNIN_ACCOUNT_DAY, name: 'account' }
    : { key: 'signin:global-day', max: SIGNIN_GLOBAL_DAY, name: 'new-address' }
  const refused = await check(pool.key, pool.max, DAY, 'day')
  // The cap warning is for a pool that is really spent, never for an outage.
  if (refused === 'day' && (await rateLimit(`${pool.key}-warned`, 1, DAY))) {
    reportWarning('account', `sign-in emails hit the daily ${pool.name} cap`, { throttle: `account:signin-${pool.name}` })
  }
  return refused
}

// What both doors tell the person. It names when to come back, because these limits
// clear hourly or daily: "wait a minute" sent people straight back to spend another of
// their network's five.
export function signInRefusalMessage(refusal: SignInRefusal): string {
  if (refusal === 'unavailable') return "We can't send sign-in emails right now. Try again in a few minutes."
  return refusal === 'hour'
    ? 'Too many sign-in emails for now. Try again in an hour.'
    : 'Too many sign-in emails today. Try again tomorrow.'
}

/**
 * Seconds until it is worth trying again, for the app's Retry-After: when the limit
 * that refused clears (the top of the hour or midnight UTC, as rate-limit.ts buckets
 * them), or a minute when the limiter was down. Never zero.
 */
export function signInRetryAfterSeconds(refusal: SignInRefusal): number {
  if (refusal === 'unavailable') return 60
  return secondsUntilWindowEnd(refusal === 'hour' ? HOUR : DAY)
}

// Does this (normalised) address already have an account? A failed lookup counts
// as no, so it falls to the smaller pool: never more mail than before the split.
export async function hasAccount(email: string): Promise<boolean> {
  const { data, error } = await supabaseServer().from('hosts').select('id').eq('email', email).maybeSingle()
  if (error) {
    reportError('account', 'sign-in account lookup failed', { err: error, throttle: 'account:signin-lookup' })
    return false
  }
  return data !== null
}
