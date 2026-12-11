import 'server-only'
import { supabaseServer } from './supabase-server'
import { newAuthToken } from './tokens'
import { hashToken } from './host-auth'
import { confirmEmail } from './email'
import { rateLimit } from './rate-limit'
import { sendGuestEmail, type GuestSendResult } from './guest-mail'

// Per-party confirmation of guest addresses (0016). Until its owner clicks the
// emailed link, an address entered at RSVP receives exactly one
// kind of email — the confirmation — and nothing else. Cookie-free, so it's
// integration-testable; the actions add the per-IP limits.

export type ConfirmTarget = 'rsvp'
import type { EmailStatus } from './types'
export type { EmailStatus }

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
/** An unconfirmed address may be re-sent a fresh link this often. */
export const CONFIRM_RESEND_AFTER_MS = DAY
/** A confirmation link works for this long after it was sent. */
export const CONFIRM_TOKEN_TTL_MS = 7 * DAY
const CONFIRMS_PER_PARTY_PER_DAY = 100

const COLS = {
  rsvp: {
    table: 'rsvps',
    email: 'reminder_email',
    confirmedAt: 'reminder_email_confirmed_at',
    tokenHash: 'reminder_email_token_hash',
    sentAt: 'reminder_email_confirm_sent_at',
  },
} as const

// Same 256-bit-input SHA-256 as host login/session tokens.
export const hashConfirmToken = hashToken

export interface ConsentState {
  email: string | null
  confirmedAt: string | null
  sentAt: string | null
}

export function emailStatus(s: ConsentState | null | undefined): EmailStatus {
  if (!s?.email) return 'none'
  return s.confirmedAt ? 'confirmed' : 'pending'
}

/**
 * Whether saving `next` should send a confirmation. Pure, so it's unit-tested.
 * New or changed address → yes (and confirmation resets). Unchanged and confirmed →
 * no. Unchanged and still pending → only once the last link is over a day old.
 */
export function shouldSendConfirmation(prev: ConsentState | null, next: string, now: Date): boolean {
  if (!prev?.email || prev.email !== next) return true
  if (prev.confirmedAt) return false
  if (!prev.sentAt) return true
  return now.getTime() - new Date(prev.sentAt).getTime() > CONFIRM_RESEND_AFTER_MS
}

/** Columns to write for a NEW/CHANGED (or re-sent) address: fresh token, unconfirmed. */
export function freshConfirmation(target: ConfirmTarget, now: Date): { token: string; columns: Record<string, unknown> } {
  const c = COLS[target]
  const token = newAuthToken() // 256-bit; only its hash is stored
  return {
    token,
    columns: { [c.confirmedAt]: null, [c.tokenHash]: hashConfirmToken(token), [c.sentAt]: now.toISOString() },
  }
}

/** Columns that clear an address and everything about its confirmation. */
export function clearedConsent(target: ConfirmTarget): Record<string, null> {
  const c = COLS[target]
  return { [c.email]: null, [c.confirmedAt]: null, [c.tokenHash]: null, [c.sentAt]: null }
}

/**
 * Per-party cap on confirmation sends. ACCEPTED TRADE-OFF: an attacker can use up
 * another party's daily cap and so delay that party's real guests' confirmations by a
 * day. The alternative (no per-party cap) lets one party be the relay's amplifier.
 */
export async function partyConfirmBudgetOk(partyId: string): Promise<boolean> {
  return rateLimit(`confirm:party:${partyId}`, CONFIRMS_PER_PARTY_PER_DAY, DAY, { failClosed: true })
}

export const confirmUrl = (target: ConfirmTarget, token: string) =>
  `${process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'}/email/confirm?k=${target}&t=${encodeURIComponent(token)}`

/**
 * Send the confirmation for a row that already holds the token's hash. On
 * 'throttled' nothing was sent, so confirm_sent_at is cleared (scoped by row id AND
 * party id) — the guest's next save retries instead of waiting out the 24h re-send.
 */
export async function sendConfirmation(
  target: ConfirmTarget,
  row: { id: string; partyId: string; email: string; token: string },
): Promise<GuestSendResult> {
  const mail = confirmEmail(confirmUrl(target, row.token))
  const result = await sendGuestEmail({ ...mail, to: row.email }, { partyId: row.partyId, kind: 'confirm' })
  if (result === 'throttled') {
    const c = COLS[target]
    await supabaseServer()
      .from(c.table)
      .update({ [c.sentAt]: null })
      .eq('id', row.id)
      .eq('party_id', row.partyId)
  }
  return result
}

export type ConfirmOutcome =
  | { ok: true; id: string; partyId: string; slug: string | null; title: string | null }
  | { ok: false; reason: 'invalid' | 'expired' }

/**
 * Confirm an address from its emailed token. One atomic update: matches only a
 * still-unconfirmed row whose link was sent in the last 7 days, and clears the hash
 * so the link works once. Called from a POST (never the GET), so link scanners
 * can't confirm on someone's behalf.
 */
export async function confirmGuestEmailToken(
  target: ConfirmTarget,
  raw: string,
  now: Date = new Date(),
): Promise<ConfirmOutcome> {
  if (!raw || raw.length > 100) return { ok: false, reason: 'invalid' }
  const c = COLS[target]
  const hash = hashConfirmToken(raw)
  const sb = supabaseServer()
  const { data } = await sb
    .from(c.table)
    .update({ [c.confirmedAt]: now.toISOString(), [c.tokenHash]: null })
    .eq(c.tokenHash, hash)
    .is(c.confirmedAt, null)
    .gt(c.sentAt, new Date(now.getTime() - CONFIRM_TOKEN_TTL_MS).toISOString())
    .select('id, party_id')
    .maybeSingle()

  if (!data) {
    // Tell "expired" apart from "never valid / already used", for the page's copy.
    const { data: stale } = await sb.from(c.table).select('id').eq(c.tokenHash, hash).maybeSingle()
    return { ok: false, reason: stale ? 'expired' : 'invalid' }
  }

  const partyId = data.party_id as string
  const { data: party } = await sb.from('parties').select('guest_slug, title').eq('id', partyId).maybeSingle()
  const slug = (party?.guest_slug as string | undefined) ?? null

  return { ok: true, id: data.id as string, partyId, slug, title: (party?.title as string | undefined) ?? null }
}
