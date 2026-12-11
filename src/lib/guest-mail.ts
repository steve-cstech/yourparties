import 'server-only'
import { createHmac } from 'node:crypto'
import { supabaseServer } from './supabase-server'
import { sendEmailOutcome, withUnsubscribeFooter, type Email, type SendOutcome } from './email'
import { rateLimit, isProd } from './rate-limit'
import { constantTimeEqual } from './parties'
import { hashToken, normaliseEmail } from './host-auth'
import { reportError } from './monitoring'
import { siteUrl } from './site-url'

// THE one path for email to guests (confirmations, reminders, recaps, announcements).
// Guest addresses are typed in by anonymous visitors, so every
// guest email goes through the same gates, in order:
//   1. the global unsubscribe list (email_suppressions);
//   2. a per-address cap — for CONFIRMATIONS ONLY. Everything else goes to an address
//      whose owner opted in, so an attacker who types a real guest's address into
//      junk parties can't use up that guest's real reminders;
//   3. a global hourly budget, split three ways so no source can starve another:
//      confirmations (GUEST_CONFIRM_HOURLY_MAX — anyone can trigger these), host-
//      triggered mail like announcements (GUEST_EMAIL_HOURLY_MAX) and the daily
//      reminder/recap batches (GUEST_SCHEDULED_HOURLY_MAX — a deferred batch email
//      has no automatic retry, so hosts' announcements mustn't be able to eat it);
//   4. an unsubscribe footer + RFC 8058 one-click List-Unsubscribe headers.
// The limits fail CLOSED in production (Redis absent/erroring → 'throttled').
//
// Host sign-in mail deliberately does NOT come through here: it calls sendEmail
// directly with its own limits, so guest-mail volume can never starve sign-in.

export type GuestMailKind = 'confirm' | 'transactional' | 'scheduled'

// What happened. Callers holding an email_sends claim keep it on everything except
// 'throttled' (nothing was sent, so releasing it is duplicate-safe and lets a later
// run retry). That includes the provider refusing the send outright (no key in
// production, Resend's 401, 403 or 429: email.ts's 'refused'). 'failed' keeps the
// claim: the provider may have accepted it (a timeout, a 5xx).
export type GuestSendResult = 'sent' | 'suppressed' | 'throttled' | 'failed'

// A sender answers a boolean (old injected senders: false is 'failed') or an outcome.
export type GuestSender = (e: Email) => Promise<boolean | SendOutcome>

/** A sender's answer as a result. Pure, so it's unit-tested. */
export function resultForSend(answer: boolean | SendOutcome): GuestSendResult {
  if (answer === true || answer === 'sent') return 'sent'
  if (answer === 'refused') return 'throttled' // nothing went out: release, re-run sends it
  return 'failed'
}

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const ADDRESS_CONFIRMS_PER_DAY = 10

const envInt = (name: string, fallback: number) => {
  const n = Number(process.env[name])
  return Number.isInteger(n) && n >= 0 && process.env[name]?.trim() ? n : fallback
}

export const normaliseGuestEmail = normaliseEmail

/**
 * The inbox an address reaches, for the unsubscribe list and the per-address cap:
 * `name+anything@` is `name@` (plus-addressing, which Gmail, Outlook, iCloud and
 * Fastmail all deliver to the same inbox), and for Gmail the dots don't count and
 * googlemail.com is gmail.com. Without this, an unsubscribed `name+1@gmail.com`
 * could still be mailed as `name+2@gmail.com`. Only ever a lookup key: mail is sent
 * to the address as typed. Mirrored in SQL by 0038's backfill.
 */
export function inboxKey(email: string): string {
  const e = normaliseGuestEmail(email)
  const at = e.lastIndexOf('@')
  if (at <= 0) return e
  let local = e.slice(0, at)
  let domain = e.slice(at + 1)
  const plus = local.indexOf('+')
  if (plus > 0) local = local.slice(0, plus)
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    domain = 'gmail.com'
    local = local.replaceAll('.', '') || local
  }
  return `${local}@${domain}`
}

// ---- unsubscribe links ------------------------------------------------------

// The HMAC key for unsubscribe links. REQUIRED in production (the build guard in
// next.config.mjs enforces it): falling back to SUPABASE_SECRET_KEY there would
// mean rotating the database key silently breaks every unsubscribe link already
// sent. Outside production it falls back like stateKey() in social-auth.ts.
function emailLinkKey(): string {
  const key = process.env.EMAIL_LINK_SECRET
  if (key) return key
  if (isProd()) throw new Error('EMAIL_LINK_SECRET is required in production. See .env.example.')
  return process.env.SUPABASE_SECRET_KEY || 'yp-local-dev-email-link-key'
}

/**
 * Stateless unsubscribe capability for one address: no DB row, never expires. The
 * "unsub:v1:" prefix is domain separation, so no other HMAC under a shared fallback
 * key (e.g. the OAuth state cookie's) can ever verify as an unsubscribe token.
 */
export function unsubscribeToken(email: string): string {
  return createHmac('sha256', emailLinkKey())
    .update(`unsub:v1:${normaliseGuestEmail(email)}`)
    .digest('base64url')
}

export function verifyUnsubscribeToken(email: string, token: string): boolean {
  if (!email || !token || token.length > 100) return false
  try {
    return constantTimeEqual(token, unsubscribeToken(email))
  } catch {
    return false // no key configured: nothing verifies
  }
}

const query = (email: string) =>
  `e=${encodeURIComponent(normaliseGuestEmail(email))}&t=${unsubscribeToken(email)}`
/** The human page (footer link): a POST button, so a link scanner can't unsubscribe. */
export const unsubscribePageUrl = (email: string) => `${siteUrl()}/unsubscribe?${query(email)}`
/** The RFC 8058 one-click endpoint mail providers POST to. */
export const unsubscribeOneClickUrl = (email: string) => `${siteUrl()}/api/email/unsubscribe?${query(email)}`

/** Footer + List-Unsubscribe headers. Pure, so it's unit-tested. */
export function withUnsubscribe(email: Email): Email {
  return {
    ...withUnsubscribeFooter(email, unsubscribePageUrl(email.to)),
    headers: {
      ...email.headers,
      'List-Unsubscribe': `<${unsubscribeOneClickUrl(email.to)}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  }
}

// Stores the address as typed and its inbox key, so every spelling of that inbox is
// suppressed (sendGuestEmail checks both).
export async function suppressEmail(email: string): Promise<boolean> {
  const exact = normaliseGuestEmail(email)
  const rows = [...new Set([exact, inboxKey(exact)])].map((e) => ({ email: e, reason: 'unsubscribe' }))
  const { error } = await supabaseServer().from('email_suppressions').upsert(rows, { onConflict: 'email' })
  return !error
}

// ---- the choke point --------------------------------------------------------

/**
 * One email per address per party: the same address on two RSVPs (two devices) is
 * mailed once. First occurrence wins, so callers pass rows oldest-first.
 */
export function dedupeByEmail<T extends { email: string }>(rows: T[]): T[] {
  const seen = new Set<string>()
  return rows.filter((r) => {
    const key = normaliseGuestEmail(r.email)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** The per-address and global-budget gates (steps 2-3), without the DB. */
export async function guestMailAllowed(email: string, kind: GuestMailKind): Promise<boolean> {
  if (kind === 'confirm') {
    // Keyed by inbox, so name+1@, name+2@… share one inbox's daily cap.
    if (!(await rateLimit(`guest-mail:addr:${hashToken(inboxKey(email))}`, ADDRESS_CONFIRMS_PER_DAY, DAY, { failClosed: true }))) {
      return false
    }
    return rateLimit('guest-mail:confirm', envInt('GUEST_CONFIRM_HOURLY_MAX', 200), HOUR, { failClosed: true })
  }
  if (kind === 'scheduled') {
    return rateLimit('guest-mail:scheduled', envInt('GUEST_SCHEDULED_HOURLY_MAX', 2000), HOUR, { failClosed: true })
  }
  return rateLimit('guest-mail:transactional', envInt('GUEST_EMAIL_HOURLY_MAX', 500), HOUR, { failClosed: true })
}

export async function sendGuestEmail(
  email: Email,
  { partyId, kind, send = sendEmailOutcome }: { partyId: string; kind: GuestMailKind; send?: GuestSender },
): Promise<GuestSendResult> {
  const to = normaliseGuestEmail(email.to)

  // The address as typed or any spelling of the same inbox (inboxKey).
  const { data, error } = await supabaseServer()
    .from('email_suppressions')
    .select('email')
    .in('email', [...new Set([to, inboxKey(to)])])
    .limit(1)
  // Can't tell whether they unsubscribed: don't send, and let the caller retry.
  if (error) return 'throttled'
  if (data && data.length > 0) return 'suppressed'

  if (!(await guestMailAllowed(to, kind))) {
    console.warn(`[guest-mail] throttled ${kind} for party ${partyId}`)
    return 'throttled'
  }

  let mail: Email
  try {
    mail = withUnsubscribe({ ...email, to })
  } catch (err) {
    // No EMAIL_LINK_SECRET in production: never send guest mail without a working
    // unsubscribe link. Nothing went out, so this is retryable.
    reportError('guest-mail', 'cannot build unsubscribe link', { err, throttle: 'guest-mail:unsubscribe' })
    return 'throttled'
  }
  // A refusal is already reported, with Resend's reason, by email.ts.
  return resultForSend(await send(mail))
}

/**
 * Release an email_sends claim after a 'throttled' result. Scoped by the claim id AND
 * the server-derived party_id, like every child-row write. Nothing was sent, so this
 * can't cause a duplicate; without it, an attacker who exhausted the budget would
 * permanently erase real reminders and recaps.
 */
export async function releaseClaim(claimId: string, partyId: string): Promise<void> {
  const { error } = await supabaseServer().from('email_sends').delete().eq('id', claimId).eq('party_id', partyId)
  // A failed release turns a deferred email into a lost one (the claim stays, so no
  // re-run sends it): it has to be visible.
  if (error) {
    reportError('guest-mail', 'could not release a throttled claim', {
      err: error,
      extra: { claimId, partyId },
      throttle: 'guest-mail:release',
    })
  }
}

/**
 * Settle an email_sends claim once its send has run: every claim-first sender ends
 * with this. 'throttled' releases the claim (above); anything else stays claimed and
 * records its outcome (0026), so the log can tell an email that went out from one
 * held back by an unsubscribe or a failed send. A failed update loses only the
 * outcome, never the claim, so it can't cause a duplicate.
 */
export async function settleClaim(claimId: string, partyId: string, result: GuestSendResult): Promise<void> {
  if (result === 'throttled') return releaseClaim(claimId, partyId)
  const { error } = await supabaseServer()
    .from('email_sends')
    .update({ outcome: result })
    .eq('id', claimId)
    .eq('party_id', partyId)
  if (error) {
    reportError('guest-mail', 'could not record send outcome', { err: error, throttle: 'guest-mail:outcome' })
  }
}
