'use server'

import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { supabaseServer } from '@/lib/supabase-server'
import { getPartyPublic } from '@/lib/parties'
import { isPartyOver } from '@/lib/datetime'
import { prepareUpload } from '@/lib/image'
import { getGuestName, setGuestName } from '@/lib/identity'
import { photoInput, deletePhotoInput, formObject } from '@/lib/validation'
import { deletePhotoWithFile, PHOTO_BUCKET, uploadImageSet } from '@/lib/storage'
import { markedPath } from '@/lib/image-variants'
import { guestBlocked, resolveGuest, resolveGuestWrite } from '@/lib/guest-write'
import { logEvent } from '@/lib/events'
import { countsAsGuestFunnel } from '@/lib/funnel'
import { clientIp, perIpLimit, rateLimit } from '@/lib/rate-limit'
import { failedWrite } from '@/lib/action-errors'
import { after } from 'next/server'
import { notifyHost } from '@/lib/push'
import type { ActionResult } from '@/lib/types'

const MAX_PHOTOS_PER_PARTY = 200

// A guest drops a photo onto the recap wall. Reuses the cover-upload pattern
// (prepareUpload, service-role storage upload) and the same choke point as
// every other guest action: party_id is re-derived from the slug, never trusted
// from the client. Owned by the guest_token so only the uploader can remove it.
//
// Uploads are refused until the party is over — the same isPartyOver rule the guest
// page uses to show the wall, so no legitimate flow breaks. The gate runs before the
// session check: it's the more specific refusal. Every file is re-encoded by
// prepareUpload (EXIF/GPS stripped, decode = content check) before it reaches the
// public bucket.
export async function addPhoto(fd: FormData): Promise<ActionResult> {
  // slug + optional guest_name go through zod (bounds the name to nameField's 60
  // chars, like every other action); the File is read separately below.
  const parsed = photoInput.safeParse(formObject(fd))
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  const { slug, guest_name } = parsed.data

  if (!(await rateLimit(`photo:${await clientIp()}`, 30, 60 * 60 * 1000))) {
    return { ok: false, error: 'Too many uploads. Try again in a bit.' }
  }
  const party = await getPartyPublic(slug)
  if (!party) return { ok: false, error: 'Party not found' }
  if (!isPartyOver(party.starts_at)) return { ok: false, error: 'The photo wall opens after the party.' }
  const guestWrite = await resolveGuestWrite(slug)
  if (!guestWrite.ok) return guestWrite
  const { partyId, token } = guestWrite

  const sb = supabaseServer()
  const { count } = await sb
    .from('photos')
    .select('id', { count: 'exact', head: true })
    .eq('party_id', partyId)
  if ((count ?? 0) >= MAX_PHOTOS_PER_PARTY) {
    return { ok: false, error: 'This photo wall is full.' }
  }

  // Same 4 MB / jpeg-png-webp limits as covers, then the re-encode and the tiles.
  const img = await prepareUpload(fd.get('photo'), 'photo')
  if (!img.ok) return img

  if (guest_name) await setGuestName(guest_name)
  const name = guest_name || (await getGuestName()) || 'Guest'
  // The original and its square tiles, all or none (uploadImageSet): no row is
  // written until every object is in the bucket.
  const path = markedPath(`${partyId}/${randomUUID()}`)
  const stored = await uploadImageSet(sb, PHOTO_BUCKET, path, img)
  if (!stored.ok) return failedWrite('guest', 'photos', stored.error, "Couldn't upload the photo just now. Please try again.")

  // The re-encode and upload take seconds: check the block again before the row
  // exists, so a guest removed meanwhile doesn't land a photo after the host's purge.
  const blocked = await guestBlocked(partyId, token)
  if (blocked) {
    await sb.storage.from(PHOTO_BUCKET).remove(stored.paths)
    return blocked
  }
  // And the cap again: uploads sent together all passed the first count while their
  // files were processed. Counting just before the insert closes most of that gap;
  // what's left (between this count and the insert) can let a burst take the wall a
  // few past MAX_PHOTOS_PER_PARTY, which is accepted.
  // A failed count reads as room, like the first one: the insert below reports a
  // real outage.
  const { count: now } = await sb
    .from('photos')
    .select('id', { count: 'exact', head: true })
    .eq('party_id', partyId)
  if ((now ?? 0) >= MAX_PHOTOS_PER_PARTY) {
    await sb.storage.from(PHOTO_BUCKET).remove(stored.paths)
    return { ok: false, error: 'This photo wall is full.' }
  }
  const publicUrl = sb.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl
  const { error } = await sb.from('photos').insert({
    party_id: partyId,
    guest_token: token,
    added_by_name: name,
    image_url: publicUrl,
  })
  if (error) {
    // Don't leave public files behind that no row points at — the whole set.
    // Best-effort: the takedown purge lists by folder prefix, so it would still
    // catch these.
    await sb.storage.from(PHOTO_BUCKET).remove(stored.paths)
    return failedWrite('guest', 'photos', error, "Couldn't save the photo just now. Please try again.")
  }

  if (await countsAsGuestFunnel(slug, partyId)) {
    // Tell the owner's phone (push.ts) — after the response, and only for real guest
    // activity: `counts` is the same exclusion as the funnel event (not the host, not demo).
    after(() => notifyHost(partyId, 'photo', name))
    await logEvent({ name: 'recap_photo_added', party_id: partyId, guest_token: token, props: {} })
  }
  revalidatePath(`/p/${slug}`)
  return { ok: true }
}

// Delete a photo. Owner-only: scoped by party_id (IDOR guard) AND guest_token
// (ownership) — a guest can only remove their own upload. File first, then the row
// (deletePhotoWithFile), so a storage failure never leaves a public orphan.
export async function deletePhoto(fd: FormData): Promise<ActionResult> {
  // The photo id is uuid-checked here, so a bad one is a refusal rather than a
  // database cast error.
  const parsed = deletePhotoInput.safeParse(formObject(fd))
  if (!parsed.success) return { ok: false, error: 'Invalid input' }
  // Its own budget, not the upload's `photo:` key (30/hour): deletes would eat it.
  const limited = await perIpLimit('photo-del', 30, 60 * 1000)
  if (limited) return limited
  const { slug, photo_id: photoId } = parsed.data
  // Removing your own row: a guest the host removed may still do this (resolveGuest).
  const guest = await resolveGuest(slug)
  if (!guest.ok) return guest
  const { partyId, token } = guest

  const res = await deletePhotoWithFile(supabaseServer(), { partyId, photoId, guestToken: token })
  if (!res.ok) {
    // not_found, forbidden and files carry readable messages (deletePhotoWithFile
    // reports a storage failure itself); a row failure carries the database's.
    return res.reason === 'row'
      ? failedWrite('guest', 'photos', res.error, "Couldn't remove the photo just now. Please try again.")
      : { ok: false, error: res.error }
  }
  revalidatePath(`/p/${slug}`)
  return { ok: true }
}
