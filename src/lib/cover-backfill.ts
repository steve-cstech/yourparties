import 'server-only'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isPartyOver, RECAP_GRACE_HOURS } from './datetime'
import { IMAGE_MAX_EDGE } from './limits'
import { imageObjectPaths, isMarked, markedPath } from './image-variants'
import { makeVariants, normalizeImage, sniffImageType, type PreparedImage } from './image'
import { bucketPathFromUrl, COVER_BUCKET, uploadImageSet } from './storage'

// One-off, re-runnable: give UPCOMING parties' legacy covers (uploaded before the
// `.r1` variant set existed, so stored unmarked and rendered as `{ src }` only) the
// full set, so their guest pages and link previews get the smaller copies. Run by
// scripts/backfill-image-variants.mjs; the logic lives here so the integration tests
// run the same code. Covers only — wall photos are out of scope.
//
// Per party, the storage-first order of setCover (ops/host.ts), so there is never a
// row pointing at a missing file, nor a public file that nothing references unless
// the run reports it:
//   1. download the legacy original (a dry run only checks that it exists);
//   2. build the set with the upload code: makeVariants, after normalizeImage for any
//      original that isn't already a clean JPEG (see cleanedOriginal);
//   3. upload the whole set under a NEW marked path in the party's folder, all or
//      nothing (uploadImageSet);
//   4. point the row at it ONLY IF it still names the old cover (a conditional
//      update) — if the host changed or removed the cover meanwhile, take the new
//      set back and skip. An update that ERRORS may still have committed, so the row
//      is read back before anything is removed: the new set is taken back only when
//      the row is known not to name it, and kept (and reported) when that's unknown;
//   5. only then remove the old original. A failure there is reported, not fatal;
//   6. read the row back once more. setCover and removeCover now write only while
//      the row still names the URL they read, so a host edit that began before step 4
//      fails instead of overwriting the new set; the re-read is the backstop for any
//      other writer. If the row moved off the new set, the set is taken back and the
//      party reported as changed.
//
// Anything left behind (a stranded set, an old file whose remove failed, a set
// uploaded before the process was killed) is a public file in the party's folder that
// stays served until the party is deleted (removePartyObjects); a re-run does not find
// it. Every such case the run sees is printed, so it can be removed by hand.
//
// Re-running is idempotent: a marked cover is skipped.

export type CoverCandidate = { id: string; slug: string; startsAt: string | null; coverUrl: string }

export type SkipReason = 'marked' | 'over' | 'not_ours' | 'changed'
export type FailStage = 'download' | 'image' | 'upload' | 'row'

export type BackfillResult =
  | { status: 'planned'; slug: string; oldPath: string; newPath: string }
  | { status: 'done'; slug: string; oldPath: string; newPath: string; oldRemoved: true }
  | { status: 'done'; slug: string; oldPath: string; newPath: string; oldRemoved: false; error: string }
  | { status: 'skipped'; slug: string; reason: SkipReason; oldPath: string | null; leftover?: string }
  | { status: 'failed'; slug: string; stage: FailStage; error: string; leftover?: string }

const PAGE = 1000

const errText = (e: unknown) =>
  e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e)

/**
 * The parties whose cover might need the set, read a page at a time with no cap.
 * Unscoped, the query keeps only upcoming (by isPartyOver's rule: start + grace not
 * yet passed, or no start at all), unmarked covers. With a `slug` it returns that
 * party whatever its state, so the run can say why it was skipped.
 */
export async function listCoverCandidates(
  sb: SupabaseClient,
  { now = new Date(), slug }: { now?: Date; slug?: string } = {},
): Promise<CoverCandidate[]> {
  const cutoff = new Date(now.getTime() - RECAP_GRACE_HOURS * 60 * 60 * 1000).toISOString()
  const out: CoverCandidate[] = []
  for (let offset = 0; ; offset += PAGE) {
    const base = sb.from('parties').select('id, guest_slug, starts_at, cover_image_url').not('cover_image_url', 'is', null)
    const q = slug
      ? base.eq('guest_slug', slug)
      : base.or(`starts_at.is.null,starts_at.gte.${cutoff}`).not('cover_image_url', 'like', '%.r1.jpg')
    const { data, error } = await q.order('id', { ascending: true }).range(offset, offset + PAGE - 1)
    if (error) throw new Error(`listing parties failed: ${error.message}`)
    for (const r of data ?? []) {
      out.push({ id: r.id as string, slug: r.guest_slug as string, startsAt: r.starts_at as string | null, coverUrl: r.cover_image_url as string })
    }
    if ((data ?? []).length < PAGE) break
  }
  return out
}

/**
 * Why a party is skipped, or its old object path when it qualifies. The query's
 * prefilter is not trusted: isMarked and isPartyOver are the rule. A URL outside
 * this party's folder in our bucket (an external demo image, say) is not ours to
 * move: removing it could take a file another row still uses.
 */
export function checkCandidate(c: CoverCandidate, now: Date): { skip: SkipReason; oldPath: string | null } | { oldPath: string } {
  const oldPath = bucketPathFromUrl(c.coverUrl, COVER_BUCKET)
  if (isMarked(c.coverUrl)) return { skip: 'marked', oldPath }
  if (isPartyOver(c.startsAt, now)) return { skip: 'over', oldPath }
  if (!oldPath || !oldPath.startsWith(`${c.id}/`)) return { skip: 'not_ours', oldPath }
  return { oldPath }
}

// Reuse the legacy original's bytes when they are already what normalizeImage makes
// (a JPEG with no metadata, upright, within the edge cap) — no second lossy encode.
// NOT every legacy cover is: the first cover uploads (2026-06-30 until sharp arrived
// on 2026-10-11) stored the host's raw file, so a PNG/WebP, EXIF/GPS, a rotation flag
// or an oversize photo is possible, and each of those goes through normalizeImage
// exactly as an upload would (an over-40 MP original fails as `image` and keeps its
// legacy cover). Don't drop this check.
// Those raw originals were only checked against the type the browser declared, so
// the real type is sniffed before sharp reads a byte: anything that isn't a JPEG goes
// straight to normalizeImage, which sniffs again and refuses what isn't an image.
async function cleanedOriginal(bytes: Buffer): Promise<{ ok: true; bytes: Buffer } | { ok: false; error: string }> {
  if (sniffImageType(bytes) === 'jpeg') {
    try {
      const m = await sharp(bytes).metadata()
      const clean =
        m.format === 'jpeg' &&
        !m.exif && !m.xmp && !m.iptc &&
        (m.orientation === undefined || m.orientation === 1) &&
        Math.max(m.width ?? 0, m.height ?? 0) <= IMAGE_MAX_EDGE
      if (clean) return { ok: true, bytes }
    } catch {
      /* unreadable: normalizeImage says so */
    }
  }
  const n = await normalizeImage(new Blob([new Uint8Array(bytes)]))
  return n.ok ? { ok: true, bytes: n.bytes } : n
}

/** The public URL for `path`, on the same origin as the URL the row already holds. */
function sameOriginUrl(sb: SupabaseClient, path: string, like: string): string {
  const u = new URL(sb.storage.from(COVER_BUCKET).getPublicUrl(path).data.publicUrl)
  const o = new URL(like)
  u.protocol = o.protocol
  u.host = o.host
  return u.href
}

async function readCover(sb: SupabaseClient, id: string): Promise<{ ok: true; url: string | null } | { ok: false; error: string }> {
  const { data, error } = await sb.from('parties').select('cover_image_url').eq('id', id).maybeSingle()
  if (error) return { ok: false, error: errText(error) }
  return { ok: true, url: (data as { cover_image_url: string | null } | null)?.cover_image_url ?? null }
}

/** Give one party's legacy cover the full set (or, with `apply: false`, say what would happen). */
export async function backfillCover(
  sb: SupabaseClient,
  c: CoverCandidate,
  { apply, now = new Date() }: { apply: boolean; now?: Date },
): Promise<BackfillResult> {
  const check = checkCandidate(c, now)
  if ('skip' in check) return { status: 'skipped', slug: c.slug, reason: check.skip, oldPath: check.oldPath }
  const oldPath = check.oldPath
  const newPath = markedPath(`${c.id}/cover-${randomUUID()}`)
  const bucket = sb.storage.from(COVER_BUCKET)
  const fail = (stage: FailStage, error: unknown, leftover?: string): BackfillResult =>
    ({ status: 'failed', slug: c.slug, stage, error: errText(error), ...(leftover ? { leftover } : {}) })

  if (!apply) {
    // Say "would move" only for a file that is there to move.
    try {
      const { data: there } = await bucket.exists(oldPath)
      if (!there) return fail('download', 'the old file is missing')
    } catch (err) {
      return fail('download', err)
    }
    return { status: 'planned', slug: c.slug, oldPath, newPath }
  }

  const { data: blob, error: dlError } = await bucket.download(oldPath)
  if (dlError || !blob) return fail('download', dlError ?? 'no data')

  const original = await cleanedOriginal(Buffer.from(await blob.arrayBuffer()))
  if (!original.ok) return fail('image', original.error)
  let img: Extract<PreparedImage, { ok: true }>
  try {
    img = { ok: true, bytes: original.bytes, contentType: 'image/jpeg', ext: 'jpg', kind: 'cover', variants: await makeVariants(original.bytes, 'cover') }
  } catch (err) {
    return fail('image', err)
  }

  // All or nothing: on any failure uploadImageSet has already taken back what landed.
  const stored = await uploadImageSet(sb, COVER_BUCKET, newPath, img)
  if (!stored.ok) return fail('upload', stored.error)

  // Nothing references the new set: take all of it back. If that fails too, say so.
  const takeBack = async (): Promise<string | undefined> => {
    const { error } = await bucket.remove(stored.paths)
    return error ? `new set ${newPath} (+4 variants) left in the folder: ${errText(error)}` : undefined
  }

  const newUrl = sameOriginUrl(sb, newPath, c.coverUrl)
  const { data: updated, error: rowError } = await sb
    .from('parties')
    .update({ cover_image_url: newUrl })
    .eq('id', c.id)
    .eq('cover_image_url', c.coverUrl)
    .select('id')
  if (rowError) {
    // An error is not a "no": the update may have committed before the answer was
    // lost. Read the row back before removing anything.
    const now = await readCover(sb, c.id)
    if (!now.ok) {
      // Unknown: a stranded set is the safer failure than a row naming missing files.
      return fail('row', rowError, `new set ${newPath} kept: the row could not be read back (${now.error}); check it by hand`)
    }
    if (now.url !== newUrl) return fail('row', rowError, await takeBack())
    // It did commit: carry on as a success.
  } else if (!updated?.length) {
    return { status: 'skipped', slug: c.slug, reason: 'changed', oldPath, ...withLeftover(await takeBack()) }
  }

  // The new set is live. The old original is now referenced by nothing.
  const { error: oldError } = await bucket.remove(imageObjectPaths(oldPath, 'cover'))

  // setCover / removeCover only write while the row still names the URL they read,
  // so one that read the old URL before our update now fails rather than overwrite
  // it. The re-read stays as the backstop for any other writer of the column.
  const after = await readCover(sb, c.id)
  if (after.ok && after.url !== newUrl) {
    return { status: 'skipped', slug: c.slug, reason: 'changed', oldPath, ...withLeftover(await takeBack()) }
  }

  if (oldError) return { status: 'done', slug: c.slug, oldPath, newPath, oldRemoved: false, error: errText(oldError) }
  return { status: 'done', slug: c.slug, oldPath, newPath, oldRemoved: true }
}

const withLeftover = (leftover: string | undefined) => (leftover ? { leftover } : {})

/** The whole run: list, then each candidate in turn (sequential — sharp work is CPU-bound). */
export async function runCoverBackfill(
  sb: SupabaseClient,
  { apply, limit, slug, now = new Date(), onResult }: {
    apply: boolean
    limit?: number
    slug?: string
    now?: Date
    onResult?: (r: BackfillResult) => void
  },
): Promise<BackfillResult[]> {
  const candidates = await listCoverCandidates(sb, { now, slug })
  const results: BackfillResult[] = []
  let worked = 0
  for (const c of candidates) {
    if (limit !== undefined && worked >= limit) break
    const r = await backfillCover(sb, c, { apply, now })
    if (r.status !== 'skipped' || r.reason === 'changed') worked++
    results.push(r)
    onResult?.(r)
  }
  return results
}
