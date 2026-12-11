import 'server-only'
import { supabaseServer } from './supabase-server'
import { announcementEmail } from './email'
import { sendGuestEmail, settleClaim, dedupeByEmail, type GuestSender, type GuestSendResult } from './guest-mail'
import { rateLimitVerdict, type RateLimitVerdict } from './rate-limit'
import { MAX_ANNOUNCEMENTS_PER_PARTY } from './limits'
import type { AnnouncementView, TemplateKey } from './types'

// Data logic for host announcements: pure and cookie-free so it stays
// integration-testable against a real database (same split as host-auth.ts). The
// actions do the capability check and call in here with a server-derived party id.

// One post can't become an unbounded mail run (nor blow the action's time budget):
// each Resend call is a network round trip, and the action awaits them all.
export const MAX_ANNOUNCEMENT_RECIPIENTS = 100
// Announcement email blasts per party per 24h. Fails CLOSED in production (it gates
// sending email): a host who wants to say more can still post — the guest page is
// the source of truth — it just isn't emailed.
const ANNOUNCEMENT_EMAILS_PER_DAY = 5
// Recipients emailed at once; each group finishes before the next starts. Resend
// allows 10 requests a second per team (its rate-limit docs, checked 2026-12-03), and
// a cron batch or a sign-in may be sending at the same moment: all 100 at once would
// get most of them refused with a 429.
export const ANNOUNCEMENT_SEND_GROUP = 5
// Each group gets a slot at least this long: when Resend answers fast, the rest of
// the slot is waited out before the next group starts, so at most 5 sends start per
// half second (10 a second), however quickly it replies.
export const ANNOUNCEMENT_GROUP_SLOT_MS = 500
// The fan-out runs inside the host's request (the post action, or the app's route),
// and a send can take up to 8s plus a rate-limit retry (email.ts). Once this is spent
// no further group is started: those guests take no claim (nothing is left half-done)
// and the notice counts only who was really reached. A group already started always
// finishes and settles every claim it took, so the worst case is this plus one group.
export const ANNOUNCEMENT_SEND_BUDGET_MS = 20_000

// Time, injectable so tests can check the pacing and the budget without waiting.
export interface Clock {
  now: () => number
  sleep: (ms: number) => Promise<void>
}
const REAL_CLOCK: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) }

export interface AnnouncementEmailResult {
  // Guests dealt with: emailed, or unsubscribed (counted as reached so the number can
  // never tell the host that an address is on the unsubscribe list).
  reached: number
  // Guests the announcement was for (yes/maybe with a confirmed address, one per address).
  recipients: number
  // The party's daily email limit: 'over' = used up, 'unavailable' = the limiter is
  // down (fail-closed in production). Either way nobody was emailed.
  limit: RateLimitVerdict
}

/** Newest first. party_id is always server-derived (slug or host token), never client input. */
export async function listAnnouncements(partyId: string): Promise<AnnouncementView[]> {
  const { data } = await supabaseServer()
    .from('announcements')
    .select('id, body, created_at')
    .eq('party_id', partyId)
    .order('created_at', { ascending: false })
    .limit(MAX_ANNOUNCEMENTS_PER_PARTY)
  return (data ?? []) as AnnouncementView[]
}

export interface AnnouncementRecipient {
  rsvpId: string
  email: string
}

/**
 * Who an announcement gets emailed to: guests who said yes or maybe AND left an
 * address when they RSVPed AND confirmed it. A 'no' RSVP has opted out of the party,
 * a guest who skipped the optional email field never asked to hear from us, and an
 * unconfirmed address may not be theirs at all. One email per address per party:
 * the same address on two RSVPs (two devices) gets it once, via the earliest RSVP.
 */
export async function announcementRecipients(partyId: string): Promise<AnnouncementRecipient[]> {
  const { data } = await supabaseServer()
    .from('rsvps')
    .select('id, reminder_email')
    .eq('party_id', partyId)
    .in('status', ['yes', 'maybe'])
    .not('reminder_email', 'is', null)
    .not('reminder_email_confirmed_at', 'is', null)
    .order('created_at', { ascending: true })
    .limit(MAX_ANNOUNCEMENT_RECIPIENTS)
  return dedupeByEmail(
    (data ?? [])
      .filter((r) => typeof r.reminder_email === 'string' && r.reminder_email.trim().length > 0)
      .map((r) => ({ rsvpId: r.id as string, email: (r.reminder_email as string).trim().toLowerCase() })),
  )
}

/**
 * Email one announcement to the party's opted-in guests; returns how many went out
 * and how many it was for, so the host can be told.
 *
 * Each send is claimed in email_sends BEFORE it's sent (the reminder-cron pattern):
 * the unique index on (rsvp_id, kind, announcement_id) means a retry or a
 * double-submit can never email the same guest about the same announcement twice, and
 * the safe direction is a missed email rather than a duplicate. Sends are awaited
 * (a serverless function may be frozen the moment the response is written, so
 * fire-and-forget would drop mail), and failures are swallowed: the announcement is
 * already posted and the guest page is the source of truth, so a mail-provider blip
 * must not turn a successful post into an error.
 *
 * Groups are paced (ANNOUNCEMENT_GROUP_SLOT_MS) and stop being started after
 * ANNOUNCEMENT_SEND_BUDGET_MS (above). `send` and `clock` are injectable so tests can
 * watch the sends without touching Resend or waiting.
 */
export async function emailAnnouncement(
  partyId: string,
  slug: string,
  announcementId: string,
  body: string,
  { send, clock = REAL_CLOCK }: { send?: GuestSender; clock?: Clock } = {},
): Promise<AnnouncementEmailResult> {
  const deadline = clock.now() + ANNOUNCEMENT_SEND_BUDGET_MS
  const recipients = await announcementRecipients(partyId)
  if (!recipients.length) return { reached: 0, recipients: 0, limit: 'ok' }
  const limit = await rateLimitVerdict(`announce:${partyId}`, ANNOUNCEMENT_EMAILS_PER_DAY, 24 * 60 * 60 * 1000, {
    failClosed: true,
  })
  if (limit !== 'ok') return { reached: 0, recipients: recipients.length, limit }

  const sb = supabaseServer()
  const { data: party } = await sb.from('parties').select('title, template_key').eq('id', partyId).maybeSingle()
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
  const mail = announcementEmail(
    (party?.title as string | null) ?? 'Your party',
    body,
    `${site}/p/${slug}`,
    (party?.template_key as TemplateKey | null | undefined) ?? null,
  )

  const sendOne = async (r: AnnouncementRecipient): Promise<GuestSendResult | null> => {
    const { data: claim, error } = await sb
      .from('email_sends')
      .insert({
        party_id: partyId,
        rsvp_id: r.rsvpId,
        kind: 'announcement',
        announcement_id: announcementId,
      })
      .select('id')
      .single()
    // Any insert failure means "don't send": 23505 is the duplicate guard doing its
    // job, and for a real error we'd rather skip than risk a double.
    if (error || !claim) return null
    const result = await sendGuestEmail({ ...mail, to: r.email }, { partyId, kind: 'transactional', send })
    await settleClaim(claim.id as string, partyId, result)
    return result
  }

  // A group at a time, through the guest-mail choke point. A partial budget hit or a
  // Resend refusal sends to some guests and not others; those have their claims
  // released, so they go out if the host re-posts. There's no automatic retry for
  // announcements — accepted. Checked before each group only, so every claim a group
  // takes is settled before the loop moves on.
  let sent = 0
  let suppressed = 0
  let slotEnds = 0
  for (let i = 0; i < recipients.length; i += ANNOUNCEMENT_SEND_GROUP) {
    if (clock.now() >= deadline) break
    // Wait out the rest of the previous group's slot (none before the first).
    const left = slotEnds - clock.now()
    if (left > 0) await clock.sleep(left)
    if (clock.now() >= deadline) break
    slotEnds = clock.now() + ANNOUNCEMENT_GROUP_SLOT_MS
    const results = await Promise.all(recipients.slice(i, i + ANNOUNCEMENT_SEND_GROUP).map(sendOne))
    sent += results.filter((r) => r === 'sent').length
    suppressed += results.filter((r) => r === 'suppressed').length
  }
  // Unsubscribed guests count as reached so the number can't show who unsubscribed,
  // but only when some email really went out: otherwise "1 of 2" would show it.
  return { reached: sent > 0 ? sent + suppressed : 0, recipients: recipients.length, limit: 'ok' }
}

/**
 * What the host is told after a post with "Email guests" ticked (both dashboards show
 * an op's notice in place of "Update posted ✓"). Nothing when there was nobody to
 * email, so the plain message stands. Pure, so it's tested without a send.
 */
export function announcementNotice(r: AnnouncementEmailResult): string | undefined {
  if (r.recipients === 0) return undefined
  if (r.limit === 'over') {
    return `Update posted ✓ Not emailed: this party has sent its ${ANNOUNCEMENT_EMAILS_PER_DAY} email updates for today. Guests will see it on the party page.`
  }
  if (r.limit === 'unavailable') {
    // The limiter is down, not the host's allowance: never say they've used it up.
    return "Update posted ✓ It couldn't be emailed just now. Guests will see it on the party page."
  }
  if (r.reached === r.recipients) return `Update posted and emailed to ${r.reached} guest${r.reached === 1 ? '' : 's'} ✓`
  if (r.reached === 0) return "Update posted ✓ The email to guests didn't go out, but they'll see it on the party page."
  return `Update posted ✓ Emailed ${r.reached} of ${r.recipients} guests. Everyone will see it on the party page.`
}
