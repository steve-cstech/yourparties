import 'server-only'
import { supabaseServer } from './supabase-server'
import { reportError, reportWarning } from './monitoring'
import { sendEmailOutcome, reminderEmail, recapEmail, hostAgainEmail } from './email'
import type { TemplateKey } from './types'
import { sendGuestEmail, settleClaim, dedupeByEmail, normaliseGuestEmail, type GuestSender } from './guest-mail'
import { DEFAULT_TZ, formatWhen, RECAP_GRACE_HOURS, zoneLabel } from './datetime'

// The daily email batches, run by Vercel Cron in production (/api/cron/emails?kind=…)
// and by scripts/send-reminders.mjs locally. This module is the single implementation:
// the cron route, the local runner and the tests all go through runEmailBatch (per
// RSVP: reminders and recaps) and runHostAgainBatch (per party: the owner's opt-in
// host-again email), so the copy and the idempotency guard can't drift apart.

export type EmailBatchKind = 'reminder' | 'recap' | 'host_again'

export interface EmailBatchResult {
  kind: EmailBatchKind
  sent: number
  skipped: number
  // Held back with nothing sent: the guest-mail budget, or Resend refusing it (a bad
  // key, a rate limit, a used-up quota). Claim released, so a re-run within the same
  // window sends it. Nonzero means mail was held back: check the budget and Resend.
  deferred: number
  // Sends Resend rejected (a 400 or 422) or that may have reached it (a timeout, a
  // 5xx). Claim kept, so no re-run sends them (a missed email beats a duplicate).
  // Reported as an error.
  failed: number
  // Parties in the window the time budget didn't reach. Reported as an error: the
  // next daily window barely overlaps this one, so their emails are missed unless the
  // batch is re-run today.
  unreached: number
  parties: number
}

// Vercel Hobby fires a daily cron anywhere in its scheduled hour (never early), so two
// consecutive runs can be up to 25h apart. Each window is therefore the 24h cadence
// PLUS this slack on the late-run side: consecutive windows always overlap rather than
// leaving a gap of start times no run covers, and the overlap is harmless because
// every send is claimed in email_sends first.
const CRON_SLACK_HOURS = 1

// Reminder: parties starting 15–40h ahead. Recap: parties that started 12–37h ago.
// A narrower window leaves start times no run ever covers (the old 18–30h reminder
// window skipped any party starting 23:00–11:00 UTC). With the 17:00 UTC run that
// means the evening before, or two evenings before for an early start.
//
// The recap's near edge IS the page's recap grace: with the half-open query below
// (starts_at < now − grace), isPartyOver is true for every party mailed, so "Open the
// recap" never lands on the live invite. Run at 12:00 UTC (vercel.json), the window is
// roughly "started yesterday (UTC)", so an evening party gets its recap next lunchtime.
//
// Host-again: parties that started 335 days ago — a fixed number of days, not "11
// months", because calendar-month arithmetic leaves gaps and overlaps around month
// ends. Same width as the others (cadence + slack); it runs with the 12:00 recap.
export const HOST_AGAIN_DAYS = 335

export const WINDOWS: Record<EmailBatchKind, { fromHours: number; toHours: number }> = {
  reminder: { fromHours: 16 - CRON_SLACK_HOURS, toHours: 40 },
  recap: { fromHours: -(RECAP_GRACE_HOURS + 24 + CRON_SLACK_HOURS), toHours: -RECAP_GRACE_HOURS },
  host_again: { fromHours: -(HOST_AGAIN_DAYS * 24 + 24 + CRON_SLACK_HOURS), toHours: -HOST_AGAIN_DAYS * 24 },
}

/** The start-time window a batch covers, as absolute instants. Pure, so it's unit-tested. */
export function windowFor(kind: EmailBatchKind, now: Date): { lo: Date; hi: Date } {
  const { fromHours, toHours } = WINDOWS[kind]
  return {
    lo: new Date(now.getTime() + fromHours * 3600e3),
    hi: new Date(now.getTime() + toHours * 3600e3),
  }
}

// One invocation must finish inside the route's maxDuration (60s) with room to flush
// Sentry, and sends are sequential (gentle on Resend). So a batch works through every
// party in its window, in start-time order, until this budget is spent — not to a
// fixed count. Ascending start time puts the parties about to leave the window first:
// the soonest reminders, the oldest recaps and host-agains. What the budget doesn't
// reach is `unreached` (see EmailBatchResult).
export const BATCH_TIME_BUDGET_MS = 45_000

// PostgREST returns at most the project's max_rows (1000 by default) per request, so
// a single select would silently drop the rest of a busy window.
const PAGE_ROWS = 1000
// Party ids per host-again "already re-hosted?" query (they go in the URL).
const REMIX_CHECK_CHUNK = 200

export interface BatchOptions {
  // Both injectable for tests, like `send`.
  budgetMs?: number
  pageRows?: number
}

type PageResult<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

// Every row a paged query matches. Throws rather than returning what it has: a DB
// fault must fail the batch (500 + Sentry), not look like a quiet day.
async function selectAll<T>(label: string, page: (from: number, to: number) => PageResult<T>, pageRows: number): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += pageRows) {
    const { data, error } = await page(from, from + pageRows - 1)
    if (error) throw new Error(`${label} failed: ${error.message}`)
    rows.push(...(data ?? []))
    if ((data?.length ?? 0) < pageRows) return rows
  }
}

function reportUnreached(kind: EmailBatchKind, unreached: number, parties: number): void {
  if (unreached === 0) return
  reportError('cron', `${kind}: ${unreached} of ${parties} parties not reached within the time budget`, {
    extra: { kind, unreached, parties },
  })
}

// Mail held back by this run. Deferred (nothing went out, claim released) is a
// warning: a same-day re-run sends it, once the guest-mail budget is raised
// (GUEST_SCHEDULED_HOURLY_MAX) or Resend's refusal is fixed (its own line, logged by
// email.ts, says why). Failed (claim kept) is an error: either Resend rejected the
// email itself (a 400 or 422, which a re-send would repeat) or the send timed out or
// hit a 5xx and may have gone out. email.ts's line for each says which. Those guests
// won't get this email, and nothing re-sends it.
function reportHeldBack(kind: EmailBatchKind, deferred: number, failed: number): void {
  if (deferred > 0) {
    reportWarning('cron', `${kind}: ${deferred} email(s) deferred (guest-mail budget or Resend refused); re-run today to send them`, {
      extra: { kind, deferred },
    })
  }
  if (failed > 0) {
    reportError('cron', `${kind}: ${failed} email(s) failed (Resend rejected them, or timed out or errored and may have taken them; see the email lines). Claims kept, not retried`, {
      extra: { kind, failed },
    })
  }
}

// The reminder's time line, in the party's own zone. A party outside the UK says whose
// clock it is ("Sat 4 Jul, 19:00 Madrid time"), because the guest reading it may not
// be on that clock; a UK party reads exactly as it always did. No brackets: the subject
// already wraps this in some.
function reminderWhen(startsAt: string, tz: string | null): string {
  const when = formatWhen(startsAt, tz) ?? ''
  return when && tz && tz !== DEFAULT_TZ ? `${when} ${zoneLabel(tz)}` : when
}

/**
 * Send one batch. Returns counts for the cron log.
 *
 * Every send is claimed in `email_sends` BEFORE it goes out, which is what makes the
 * whole thing safe to re-run: the unique index on
 * (rsvp_id, kind, coalesce(announcement_id, nil)) means an overlapping cron run, a
 * manual trigger or a retry skips anything already sent. Claiming first is the safe
 * direction — a crash mid-send costs one missed email, whereas logging afterwards
 * costs a duplicate on every retry.
 *
 * Only CONFIRMED addresses are mailed, once per address per party, and every send
 * goes through the guest-mail choke point (suppressions, budget, unsubscribe). A
 * 'throttled' send (the budget, or Resend refusing it) releases its claim — nothing
 * went out, so a re-run while the
 * party is still in its window (a manual trigger, e.g. scripts/send-reminders.mjs)
 * sends it. The daily cron alone does NOT reliably retry it: each party falls inside one
 * scheduled run (two only in the slack overlap), so a deferred reminder is missed
 * unless re-triggered that day.
 * `deferred` in the result (and the cron log) is the signal. A send that may have
 * reached Resend (a timeout, a 5xx) keeps its claim and counts as `failed`.
 *
 * `send` is injectable so tests can assert the emails without touching Resend.
 */
export async function runEmailBatch(
  kind: 'reminder' | 'recap',
  now: Date = new Date(),
  send: GuestSender = sendEmailOutcome,
  { budgetMs = BATCH_TIME_BUDGET_MS, pageRows = PAGE_ROWS }: BatchOptions = {},
): Promise<EmailBatchResult> {
  const deadline = Date.now() + budgetMs
  const sb = supabaseServer()
  const { lo, hi } = windowFor(kind, now)
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'

  // Throws on a DB fault (and so fails the Sentry Cron monitor's check-in).
  const parties = await selectAll(
    'parties query',
    (from, to) =>
      sb
        .from('parties')
        .select('id, guest_slug, title, starts_at, time_zone, guest_list_visible, template_key')
        .gte('starts_at', lo.toISOString())
        .lt('starts_at', hi.toISOString()) // half-open: hi is the recap grace edge, never included
        .order('starts_at', { ascending: true })
        .order('id', { ascending: true }) // a stable order, so pages neither skip nor repeat
        .range(from, to),
    pageRows,
  )

  let sent = 0
  let skipped = 0
  let deferred = 0
  let failed = 0
  // A party counts as reached only once its recipient loop has finished: the
  // deadline is checked before every send, and running out mid-party breaks out of
  // both loops without counting it, so `unreached` names it for a same-day re-run
  // (the claim-first pattern makes that safe). A party whose rsvps query failed
  // is unreached too — a failed query is not an empty party.
  let reached = 0

  parties: for (const party of parties) {
    if (Date.now() >= deadline) break
    const url = `${site}/p/${party.guest_slug}`
    // Reminders go to people who might turn up. The recap goes to everyone who left
    // an address, including the guests who said they couldn't come.
    const statuses = kind === 'recap' ? ['yes', 'no', 'maybe'] : ['yes', 'maybe']

    const { data: rsvpRows, error: rsvpsError } = await sb
      .from('rsvps')
      .select('id, guest_token, guest_name, reminder_email')
      .eq('party_id', party.id)
      .not('reminder_email', 'is', null)
      .not('reminder_email_confirmed_at', 'is', null)
      .in('status', statuses)
      .order('created_at', { ascending: true })
    const queryFailed = (what: string, err: unknown, note = '') =>
      reportError('cron', `${kind}: ${what} query failed${note}`, { err, extra: { partyId: party.id }, throttle: `cron:${what}` })
    if (rsvpsError) {
      queryFailed('rsvps', rsvpsError)
      continue
    }
    const rsvps = dedupeByEmail((rsvpRows ?? []).map((r) => ({ ...r, email: r.reminder_email as string })))

    // One query for the whole party rather than one per guest: the reminder tells each
    // guest what they personally signed up to bring. If it fails, the email still goes,
    // without the extras — a reminder beats no reminder.
    const bringingByToken = new Map<string, string[]>()
    let photoCount = 0
    if (kind === 'reminder') {
      const { data: claims, error: claimsError } = await sb
        .from('claims')
        .select('guest_token, qty, items(name)')
        .eq('party_id', party.id)
      if (claimsError) queryFailed('claims', claimsError, ', sending without the bring list')
      for (const c of claims ?? []) {
        const name = (c.items as unknown as { name?: string } | null)?.name
        if (!name) continue
        const list = bringingByToken.get(c.guest_token as string) ?? []
        list.push(`${name} ×${c.qty}`)
        bringingByToken.set(c.guest_token as string, list)
      }
    } else {
      const { count, error: photosError } = await sb
        .from('photos')
        .select('id', { count: 'exact', head: true })
        .eq('party_id', party.id)
      if (photosError) queryFailed('photos', photosError, ', sending without the photo count')
      photoCount = count ?? 0
    }

    for (const r of rsvps) {
      if (Date.now() >= deadline) break parties
      // Claimed per RSVP (the recipient index) AND per address per party (0030), so a
      // second run seeing this party can't mail the same address through another RSVP.
      // The claim records the start the email is about (0048): a reminder claim
      // survives a move back to that date (a reopened vote re-picking it), and only
      // that, so guests aren't reminded twice of the same day. Recaps carry it too;
      // nothing reads it there.
      const { data: claim, error } = await sb
        .from('email_sends')
        .insert({
          party_id: party.id,
          rsvp_id: r.id,
          kind,
          recipient_email: normaliseGuestEmail(r.email),
          party_starts_at: party.starts_at,
        })
        .select('id')
        .single()
      if (error || !claim) {
        // 23505 = already sent; any other error means don't send either, but say so.
        if (error && error.code !== '23505') {
          reportError('cron', `${kind}: email_sends claim failed`, {
            err: error,
            extra: { code: error.code },
            throttle: 'cron:claim',
          })
        }
        skipped++
        continue
      }
      const email =
        kind === 'recap'
          ? recapEmail(
              party.title as string,
              url,
              r.guest_name as string,
              photoCount,
              Boolean(party.guest_list_visible), // the recap page hides "Who came" otherwise
              party.template_key as TemplateKey | null,
            )
          : reminderEmail(
              party.title as string,
              reminderWhen(party.starts_at as string, party.time_zone as string | null),
              url,
              r.guest_name as string,
              bringingByToken.get(r.guest_token as string) ?? [],
              party.template_key as TemplateKey | null,
            )
      const result = await sendGuestEmail({ ...email, to: r.email }, { partyId: party.id, kind: 'scheduled', send })
      if (result === 'sent') sent++
      else if (result === 'throttled') deferred++
      else if (result === 'failed') failed++
      await settleClaim(claim.id as string, party.id, result)
    }
    reached++
  }

  // Loud on purpose: deferred guests miss this email unless someone re-runs the batch
  // while the party is still in its window (fix the cause first).
  reportHeldBack(kind, deferred, failed)
  const unreached = parties.length - reached
  reportUnreached(kind, unreached, parties.length)
  return { kind, sent, skipped, deferred, failed, unreached, parties: parties.length }
}

/**
 * The host-again batch: one email per opted-in party, to its owner's account address,
 * 335 days after it started, linking to a pre-filled /create.
 *
 * Same claim-first rules as runEmailBatch, keyed by party instead of RSVP: the claim
 * is email_sends (party_id, kind 'host_again'), unique per party by its own partial
 * index (0023), so a re-run skips it and two parties never collide. It goes through
 * sendGuestEmail like guest mail — suppressions, the scheduled budget and the
 * unsubscribe footer all apply — and a 'throttled' send releases its claim.
 *
 * Skipped: a party whose owner has already hosted it again since it started (a
 * party_created event with props.remix_of = this party and props.own_remix; a guest's
 * remix doesn't count). Guests are never emailed and
 * nothing of theirs is copied: the link only pre-fills the owner's new party.
 */
export async function runHostAgainBatch(
  now: Date = new Date(),
  send: GuestSender = sendEmailOutcome,
  { budgetMs = BATCH_TIME_BUDGET_MS, pageRows = PAGE_ROWS }: BatchOptions = {},
): Promise<EmailBatchResult> {
  const deadline = Date.now() + budgetMs
  const sb = supabaseServer()
  const { lo, hi } = windowFor('host_again', now)
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'

  const parties = await selectAll(
    'host-again parties query',
    (from, to) =>
      sb
        .from('parties')
        .select('id, guest_slug, title, starts_at, template_key, host:hosts(email)')
        .eq('remind_next_year', true)
        .not('owner_id', 'is', null)
        .gte('starts_at', lo.toISOString())
        .lt('starts_at', hi.toISOString())
        .order('starts_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to),
    pageRows,
  )

  let sent = 0
  let skipped = 0
  let deferred = 0
  let failed = 0

  // Has the owner already hosted it again? A query per 200 parties rather than
  // one per party. Only the OWNER's remixes count (own_remix): a guest remixing the
  // party is a guest→host conversion, not the host coming back, and must not cost the
  // owner their reminder.
  const ids = parties.map((p) => p.id as string)
  const ownRemixes: { remix_of: string; created_at: string }[] = []
  let eventsFailed = false
  // Chunked: the ids travel in the request URL, and a window is no longer capped.
  for (let i = 0; i < ids.length && !eventsFailed; i += REMIX_CHECK_CHUNK) {
    const { data: remixRows, error: eventsError } = await sb
      .from('events')
      .select('created_at, remix_of:props->>remix_of')
      .eq('name', 'party_created')
      .eq('props->>own_remix', 'true')
      .in('props->>remix_of', ids.slice(i, i + REMIX_CHECK_CHUNK))
    if (eventsError) {
      // Can't tell: don't nudge anyone this run. Reported, not retried.
      eventsFailed = true
      reportError('cron', 'host_again: re-hosted check failed', {
        err: eventsError,
        throttle: 'cron:host-again-events',
      })
    } else {
      ownRemixes.push(...((remixRows ?? []) as unknown as { remix_of: string; created_at: string }[]))
    }
  }
  const rehostedSince = (partyId: string, startsAt: string) => {
    const since = new Date(startsAt).getTime()
    return ownRemixes.some((r) => r.remix_of === partyId && new Date(r.created_at).getTime() >= since)
  }

  let reached = 0
  for (const party of parties) {
    if (Date.now() >= deadline) break
    reached++
    const to = (party.host as unknown as { email?: string } | null)?.email
    if (!to || eventsFailed || rehostedSince(party.id as string, party.starts_at as string)) {
      skipped++
      continue
    }

    const { data: claim, error } = await sb
      .from('email_sends')
      .insert({ party_id: party.id, kind: 'host_again' })
      .select('id')
      .single()
    if (error || !claim) {
      if (error && error.code !== '23505') {
        reportError('cron', 'host_again: email_sends claim failed', {
          err: error,
          extra: { code: error.code },
          throttle: 'cron:claim',
        })
      }
      skipped++
      continue
    }

    // via=host_again withholds attribution: the owner may click this on a device with
    // neither their host cookie nor a session (see createParty).
    const createUrl = `${site}/create?from=${party.guest_slug}&via=host_again`
    const result = await sendGuestEmail(
      { ...hostAgainEmail(party.title as string, createUrl, party.template_key as TemplateKey | null), to },
      { partyId: party.id, kind: 'scheduled', send },
    )
    if (result === 'sent') sent++
    else if (result === 'throttled') deferred++
    else if (result === 'failed') failed++
    await settleClaim(claim.id as string, party.id, result)
  }

  reportHeldBack('host_again', deferred, failed)
  const unreached = parties.length - reached
  reportUnreached('host_again', unreached, parties.length)
  return { kind: 'host_again', sent, skipped, deferred, failed, unreached, parties: parties.length }
}
