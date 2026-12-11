import 'server-only'
import { supabaseServer } from './supabase-server'
import { failedWrite } from './action-errors'
import { getPartyPublic } from './parties'
import { adminEmails } from './admin'
import { sendEmail, reportAlertEmail } from './email'
import { rateLimit } from './rate-limit'
import { reportWarning } from './monitoring'
import { siteUrl } from './site-url'
import { deletePartyWithFiles, deletePhotoWithFile } from './storage'

// Report data logic. Cookie-free (same split as host-auth.ts / announcements.ts) so
// it stays integration-testable against a real database.

export const REPORT_REASONS = ['spam', 'harassment', 'safety', 'other'] as const
export type ReportReason = (typeof REPORT_REASONS)[number]
export type ReportStatus = 'open' | 'actioned' | 'dismissed'

export interface ReportRow {
  id: string
  created_at: string
  party_id: string | null
  party_slug: string
  party_title: string
  // Set when the report is about one photo on the wall (0017). No FK, so it keeps
  // naming the photo after it's removed — "set but gone" means already removed.
  photo_id: string | null
  reason: ReportReason
  detail: string | null
  status: ReportStatus
  resolved_at: string | null
  resolution_note: string | null
}

// The admin queue never selects reporter_ip: it's kept for abuse triage, not review.
const REPORT_COLUMNS =
  'id, created_at, party_id, party_slug, party_title, photo_id, reason, detail, status, resolved_at, resolution_note'

/**
 * A photo, only if it is on the given (server-derived) party. The one check both the
 * report page and createReport use, so a client-supplied photo id is never trusted
 * on its own (cross-party IDOR guard). The id must already be a valid UUID.
 */
export async function photoOnParty(
  partyId: string,
  photoId: string,
): Promise<{ id: string; image_url: string } | null> {
  const { data } = await supabaseServer()
    .from('photos')
    .select('id, image_url')
    .eq('id', photoId)
    .eq('party_id', partyId)
    .maybeSingle()
  return (data as { id: string; image_url: string } | null) ?? null
}

export type CreateReportResult = { ok: true; id: string } | { ok: false; error: string }

/**
 * File a report. The party is resolved from its public slug — the client never
 * supplies a party id — and the slug/title are snapshotted so the record survives a
 * takedown. A slug that doesn't resolve is a clean refusal: slug existence is
 * already public via the party page itself (/p/[slug]), so there's nothing to
 * protect here, and this action is per-IP rate-limited like every public write.
 *
 * A photo report carries a client-supplied photo id, so it is re-verified against
 * the slug-derived party id (the IDOR choke point): a photo from another party is
 * refused exactly like one that doesn't exist.
 */
export async function createReport(input: {
  slug: string
  reason: ReportReason
  detail?: string
  photoId?: string
  reporterIp: string
}): Promise<CreateReportResult> {
  const party = await getPartyPublic(input.slug)
  if (!party) return { ok: false, error: 'That party could not be found.' }

  if (input.photoId && !(await photoOnParty(party.id, input.photoId))) {
    return { ok: false, error: 'That photo could not be found.' }
  }

  const { data, error } = await supabaseServer()
    .from('reports')
    .insert({
      party_id: party.id,
      party_slug: input.slug,
      party_title: party.title,
      photo_id: input.photoId ?? null,
      reason: input.reason,
      detail: input.detail?.trim() ? input.detail.trim() : null,
      reporter_ip: input.reporterIp,
    })
    .select('id')
    .maybeSingle()
  if (error) return failedWrite('guest', 'reports', error, 'Could not send the report just now. Please try again.')
  if (!data) return { ok: false, error: 'Could not send the report.' }
  return { ok: true, id: data.id as string }
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Tell the founder a party was reported. Host-mail path: `sendEmail` directly (never
 * sendGuestEmail), so guest volume can't starve it and it can't starve guests. Two
 * caps, both counting calls (not recipients) and both fail-closed: 3 a day per
 * reporter IP, checked first so one reporter can't spend the shared budget, then 20 a
 * day overall, so a flood of reports can't turn into a flood of mail. A capped report
 * is still saved and queued; it just sends no email. Never throws.
 */
export async function alertAdminsOfReport(
  r: { slug: string; reason: ReportReason; detail: string | null; photo: boolean },
  reporterIp: string,
): Promise<'sent' | 'failed' | 'capped' | 'none'> {
  const admins = adminEmails()
  if (!admins.length) return 'none'
  if (!(await rateLimit(`report-alert:${reporterIp}`, 3, DAY_MS, { failClosed: true }))) return 'capped'
  if (!(await rateLimit('report-alert:global', 20, DAY_MS, { failClosed: true }))) {
    // Once a day, not once per capped call: the throttle key alone would still warn
    // every minute on every instance while reports keep arriving.
    if (await rateLimit('report-alert:cap-warned', 1, DAY_MS)) {
      reportWarning('reports', 'report alert cap reached', { throttle: 'reports:alert-cap' })
    }
    return 'capped'
  }
  // sendEmail reports its own failures and never throws.
  const adminUrl = `${siteUrl()}/admin`
  const sent = await Promise.all(admins.map((to) => sendEmail(reportAlertEmail(to, r, adminUrl))))
  return sent.some(Boolean) ? 'sent' : 'failed'
}

/** The review queue. Newest first; `status` filters it. */
export async function listReports(status: ReportStatus = 'open', limit = 100): Promise<ReportRow[]> {
  const { data } = await supabaseServer()
    .from('reports')
    .select(REPORT_COLUMNS)
    .eq('status', status)
    .order('created_at', { ascending: false })
    .limit(limit)
  return (data ?? []) as ReportRow[]
}

/** Open-report count per party, so the queue can flag a party reported repeatedly. */
export async function openReportCounts(): Promise<Record<string, number>> {
  const { data } = await supabaseServer()
    .from('reports')
    .select('party_id')
    .eq('status', 'open')
    .not('party_id', 'is', null)
  const counts: Record<string, number> = {}
  for (const r of data ?? []) {
    const id = r.party_id as string
    counts[id] = (counts[id] ?? 0) + 1
  }
  return counts
}

export async function resolveReport(
  id: string,
  status: Exclude<ReportStatus, 'open'>,
  note?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await supabaseServer()
    .from('reports')
    .update({
      status,
      resolved_at: new Date().toISOString(),
      resolution_note: note?.trim() ? note.trim() : null,
    })
    .eq('id', id)
  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

export type TakeDownResult = { ok: true; slug: string } | { ok: false; error: string }

/**
 * Delete a party — its stored files included — and close every open report about
 * it as actioned.
 *
 * The cover and photos are the content a takedown exists to remove, so this goes
 * through deletePartyWithFiles (files first, then the row, then a sweep). If the
 * file purge fails the party is left intact and the admin can simply retry; deleting
 * the row first would null `reports.party_id` and lose the "Take down" button with
 * the files still up.
 *
 * The reports survive — `party_id` is ON DELETE SET NULL and the slug/title were
 * snapshotted at report time — so the decision stays auditable after the party is
 * gone. The closure is matched by that snapshotted slug, NOT by party_id: the delete
 * has already nulled `reports.party_id` by the time the update runs, so an
 * id-scoped update would silently match nothing (caught in the browser walkthrough).
 */
export async function takeDownPartyById(
  partyId: string,
  note?: string,
): Promise<TakeDownResult> {
  const sb = supabaseServer()
  const { data: party } = await sb
    .from('parties')
    .select('id, guest_slug')
    .eq('id', partyId)
    .maybeSingle()
  if (!party) return { ok: false, error: 'That party no longer exists.' }

  const del = await deletePartyWithFiles(sb, partyId)
  if (!del.ok) {
    return {
      ok: false,
      error:
        del.stage === 'files'
          ? "Could not remove all of the party's files; the party was NOT deleted. Try again."
          : del.error,
    }
  }

  const closeError = await closeOpenReports(sb, 'party_slug', party.guest_slug as string, note, 'Party taken down.')
  // The party IS deleted at this point, so a closure failure must not read as
  // failure-to-delete (a retry would just say the party is gone). Say what happened
  // and what to do: the queue still shows those reports for manual closing.
  if (closeError) {
    return {
      ok: false,
      error: 'Party deleted, but closing its reports failed. Close them from the queue.',
    }
  }

  return { ok: true, slug: party.guest_slug as string }
}

// `slug` on a failure means the photo WAS removed (only closing its reports failed),
// so the caller must still revalidate.
export type RemovePhotoResult = { ok: true; slug: string } | { ok: false; error: string; slug?: string }

/**
 * Remove one reported photo — file and row — and close the open reports about it.
 *
 * The file and row go through deletePhotoWithFile (file first; a storage error stops
 * everything with the photo intact, so the admin can retry) — the same path as the
 * host's and uploader's own deletes. `reports.photo_id` has no FK (0017), so the
 * reports still name the photo after the row delete and are closed by it. Returns
 * the party's slug so the caller can revalidate its page; revalidation lives in the
 * action, like takeDownParty.
 */
export async function removePhotoById(photoId: string, note?: string): Promise<RemovePhotoResult> {
  const sb = supabaseServer()
  // One round trip: the photo plus its party's slug (inner join — no party, no photo).
  const { data: photo } = await sb
    .from('photos')
    .select('party_id, parties!inner(guest_slug)')
    .eq('id', photoId)
    .maybeSingle()
  if (!photo) return { ok: false, error: 'That photo no longer exists.' }
  const slug = (photo.parties as unknown as { guest_slug: string }).guest_slug

  const del = await deletePhotoWithFile(sb, { partyId: photo.party_id as string, photoId })
  if (!del.ok) return { ok: false, error: del.error }

  const closeError = await closeOpenReports(sb, 'photo_id', photoId, note, 'Photo removed.')
  // The photo IS gone at this point, so don't report failure-to-remove.
  if (closeError) {
    return {
      ok: false,
      error: 'Photo removed, but closing its reports failed. Close them from the queue.',
      slug,
    }
  }

  return { ok: true, slug }
}

/**
 * Close every open report matching `column = value` as actioned, recording the
 * admin's note (or the default). Shared by takedown (by snapshotted slug) and photo
 * removal (by photo id). Returns the error, if any — callers decide how to word it,
 * since by then the destructive part has already happened.
 */
async function closeOpenReports(
  sb: ReturnType<typeof supabaseServer>,
  column: 'party_slug' | 'photo_id',
  value: string,
  note: string | undefined,
  defaultNote: string,
) {
  const { error } = await sb
    .from('reports')
    .update({
      status: 'actioned',
      resolved_at: new Date().toISOString(),
      resolution_note: note?.trim() ? note.trim() : defaultNote,
    })
    .eq(column, value)
    .eq('status', 'open')
  return error
}
