import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { reportError } from './monitoring'
import { imageObjectPaths, isMarked, variantOf } from './image-variants'
import type { PreparedImage } from './image'

// Bucket names, declared once next to the URL parser they're always paired with.
// They must match the buckets created in 0003_cover.sql / 0006_photos.sql.
export const COVER_BUCKET = 'party-covers'
export const PHOTO_BUCKET = 'party-photos'

// Short CDN/browser cache on every upload, so a deleted object stops being served
// within ~5 minutes rather than the 1h Supabase default (Pro's Smart CDN also
// invalidates on delete; this covers Free).
export const UPLOAD_CACHE_CONTROL = '300'

const REMOVE_CHUNK = 100

export type StoredImageSet = { ok: true; paths: string[] } | { ok: false; error: unknown }

/**
 * Store one prepared image — the original at its MARKED path (`markedPath(stem)`)
 * and every variant beside it — all or nothing. The uploads run in parallel; if any
 * fails, the whole set is removed again (removing a name that never landed is not
 * an error) and the failure is returned, so the caller writes no row. Callers write
 * the row only after this succeeds, and on a later failure remove `paths` — the
 * whole set, never just the original.
 */
export async function uploadImageSet(
  sb: SupabaseClient,
  bucket: string,
  path: string,
  img: Extract<PreparedImage, { ok: true }>,
): Promise<StoredImageSet> {
  // An unmarked path would store variants nothing can find again from the row's
  // URL (imageObjectPaths, the delete paths): refuse rather than orphan them.
  if (!isMarked(path)) return { ok: false, error: new Error(`uploadImageSet: unmarked path ${path}`) }
  const objects = [
    { path, bytes: img.bytes, contentType: img.contentType as string },
    ...img.variants.map((v) => ({ path: variantOf(path, v.spec) as string, bytes: v.bytes, contentType: v.contentType as string })),
  ]
  const results = await Promise.all(
    objects.map((o) =>
      sb.storage.from(bucket).upload(o.path, o.bytes, { contentType: o.contentType, cacheControl: UPLOAD_CACHE_CONTROL }),
    ),
  )
  const failure = results.find((r) => r.error)
  if (!failure) return { ok: true, paths: objects.map((o) => o.path) }
  // Take back whatever landed. The set's full list, not just the uploads that
  // succeeded: one that reported an error may still have been written.
  const { error: cleanupError } = await sb.storage.from(bucket).remove(imageObjectPaths(path, img.kind))
  if (cleanupError) {
    reportError('storage', 'removing a part-uploaded image set failed', { err: cleanupError, throttle: 'storage:set-cleanup' })
  }
  return { ok: false, error: failure.error }
}

/**
 * Delete every stored object for a party, in both buckets.
 *
 * Lists by FOLDER PREFIX rather than by the URLs in the database: every upload path
 * is `${partyId}/<file>` (flat), so this also catches orphans the DB never pointed
 * at — a failed insert after upload, a replaced cover whose cleanup failed.
 *
 * Collect-then-delete, never page-while-deleting: removing objects while paging
 * with an offset shifts the remainder under the cursor and silently skips some.
 * Folder entries (id === null) are skipped — paths are flat, and a folder can't be
 * removed by name. Any list/remove error is a failure, so callers can stop before
 * an irreversible row delete. `pageSize` exists only so a test can force paging.
 */
export async function removePartyObjects(
  sb: SupabaseClient,
  partyId: string,
  opts: { pageSize?: number } = {},
): Promise<{ ok: true; removed: number } | { ok: false; error: string }> {
  const results = await Promise.all(
    [COVER_BUCKET, PHOTO_BUCKET].map((b) => removeFolder(sb, b, partyId, opts.pageSize ?? 1000)),
  )
  let removed = 0
  for (const r of results) {
    if (!r.ok) return r
    removed += r.removed
  }
  return { ok: true, removed }
}

async function removeFolder(
  sb: SupabaseClient,
  bucket: string,
  folder: string,
  pageSize: number,
): Promise<{ ok: true; removed: number } | { ok: false; error: string }> {
  const paths: string[] = []
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await sb.storage
      .from(bucket)
      .list(folder, { limit: pageSize, offset, sortBy: { column: 'name', order: 'asc' } })
    if (error) return { ok: false, error: error.message }
    for (const o of data ?? []) if (o.id !== null) paths.push(`${folder}/${o.name}`)
    if ((data ?? []).length < pageSize) break
  }
  for (let i = 0; i < paths.length; i += REMOVE_CHUNK) {
    const { error } = await sb.storage.from(bucket).remove(paths.slice(i, i + REMOVE_CHUNK))
    if (error) return { ok: false, error: error.message }
  }
  return { ok: true, removed: paths.length }
}

/**
 * Delete a party row AND its stored files — the one sequence behind both the admin
 * takedown (takeDownPartyById) and the host's own delete (hostDeleteParty).
 *
 * Files go FIRST: the buckets are public and objects don't cascade with the row. If
 * the purge fails we stop with the party intact (`stage: 'files'`), so the caller
 * can say "not deleted, try again" — deleting the row first would leave the files
 * served with nothing left to retry from. After the row delete, a best-effort second
 * sweep catches a guest upload that landed in between (its photo row cascaded away,
 * but the file would otherwise stay public).
 */
export async function deletePartyWithFiles(
  sb: SupabaseClient,
  partyId: string,
): Promise<{ ok: true } | { ok: false; stage: 'files' | 'row'; error: string }> {
  const purge = await removePartyObjects(sb, partyId)
  if (!purge.ok) return { ok: false, stage: 'files', error: purge.error }

  const { error } = await sb.from('parties').delete().eq('id', partyId)
  if (error) return { ok: false, stage: 'row', error: error.message }

  await removePartyObjects(sb, partyId) // best-effort sweep for a racing upload
  return { ok: true }
}

export type DeletePhotoResult =
  | { ok: true }
  | { ok: false; reason: 'not_found' | 'forbidden' | 'files' | 'row'; error: string }

/**
 * Delete one wall photo — its public file AND its row. The single path behind the
 * uploader's own delete, the host's delete and the admin's removal of a reported
 * photo, so all three fail the same way.
 *
 * Scoped by the caller's SERVER-derived party id (the IDOR guard: a photo id from
 * another party matches nothing). With `guestToken`, only that uploader's own photo
 * qualifies.
 *
 * The file goes FIRST and a storage error stops everything with the photo intact,
 * so the user can retry. The reverse order would leave a public file with no row
 * pointing at it — still served, and invisible to every remove button. A URL that
 * isn't in our bucket has no file of ours to remove, so only the row goes.
 */
export async function deletePhotoWithFile(
  sb: SupabaseClient,
  { partyId, photoId, guestToken }: { partyId: string; photoId: string; guestToken?: string },
): Promise<DeletePhotoResult> {
  const { data: row, error: lookupError } = await sb
    .from('photos')
    .select('image_url, guest_token')
    .eq('id', photoId)
    .eq('party_id', partyId)
    .maybeSingle()
  // A failed lookup is a failure ('row', like a failed delete: the caller wraps the
  // detail), never "not found" — which would read as "nothing to do" to the admin queue.
  if (lookupError) return { ok: false, reason: 'row', error: lookupError.message }
  if (!row) return { ok: false, reason: 'not_found', error: 'Not found' }
  if (guestToken !== undefined && row.guest_token !== guestToken) {
    return { ok: false, reason: 'forbidden', error: "That isn't yours to remove." }
  }

  const files = await removePhotoFiles(sb, [row.image_url as string])
  if (!files.ok) return files

  let del = sb.from('photos').delete().eq('id', photoId).eq('party_id', partyId)
  if (guestToken !== undefined) del = del.eq('guest_token', guestToken)
  const { error } = await del
  if (error) return { ok: false, reason: 'row', error: error.message }
  return { ok: true }
}

// The files behind some wall photos, by their stored public URLs, in one call: each
// original plus every variant it may have (imageObjectPaths — just the original for
// an unmarked, pre-variant upload). A URL that isn't in our bucket has no file of
// ours, so it's skipped. The caller only gets the sentence, so the storage detail is
// reported here, once for every door.
async function removePhotoFiles(sb: SupabaseClient, urls: string[]): Promise<DeletePhotoResult> {
  const paths = urls
    .map((u) => bucketPathFromUrl(u, PHOTO_BUCKET))
    .filter((p): p is string => p !== null)
    .flatMap((p) => imageObjectPaths(p, 'photo'))
  if (!paths.length) return { ok: true }
  const { error } = await sb.storage.from(PHOTO_BUCKET).remove(paths)
  if (!error) return { ok: true }
  reportError('storage', 'photo file removal failed', { err: error, throttle: 'storage:photo-remove' })
  return { ok: false, reason: 'files', error: "Couldn't remove the photo. Nothing was deleted — try again." }
}

/**
 * Delete every wall photo one guest uploaded to a party (removing a guest): the same
 * files-first rule as deletePhotoWithFile, in a constant number of calls rather than
 * three per photo. Rows go by the ids listed, not by token, so a photo uploaded
 * mid-call keeps its row and is never left as a file nothing points at.
 */
export async function deleteGuestPhotosWithFiles(
  sb: SupabaseClient,
  { partyId, guestToken }: { partyId: string; guestToken: string },
): Promise<DeletePhotoResult> {
  return deletePhotosWithFiles(sb, partyId, guestToken)
}

/**
 * Delete every wall photo on a party, files first, keeping the party and its cover
 * (the live example's daily reset). Same rules as deleteGuestPhotosWithFiles.
 */
export async function deletePartyPhotosWithFiles(sb: SupabaseClient, partyId: string): Promise<DeletePhotoResult> {
  return deletePhotosWithFiles(sb, partyId)
}

async function deletePhotosWithFiles(
  sb: SupabaseClient,
  partyId: string,
  guestToken?: string,
): Promise<DeletePhotoResult> {
  let list = sb.from('photos').select('id, image_url').eq('party_id', partyId)
  if (guestToken !== undefined) list = list.eq('guest_token', guestToken)
  const { data: rows, error: listError } = await list
  if (listError) return { ok: false, reason: 'row', error: listError.message }
  if (!rows?.length) return { ok: true }

  const files = await removePhotoFiles(sb, rows.map((r) => r.image_url as string))
  if (!files.ok) return files

  const { error } = await sb
    .from('photos')
    .delete()
    .eq('party_id', partyId)
    .in('id', rows.map((r) => r.id as string))
  if (error) return { ok: false, reason: 'row', error: error.message }
  return { ok: true }
}

// Derive the in-bucket object path from a stored public Storage URL, e.g.
// ".../storage/v1/object/public/party-covers/<id>/cover-x.jpg" + "party-covers"
// -> "<id>/cover-x.jpg". Returns null if the URL doesn't belong to that bucket.
// Shared by the cover- and photo-upload actions so the parsing rule lives once.
export function bucketPathFromUrl(url: string | null | undefined, bucket: string): string | null {
  if (!url) return null
  const marker = `/${bucket}/`
  const i = url.indexOf(marker)
  if (i === -1) return null
  return url.slice(i + marker.length) || null
}
