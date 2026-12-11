'use server'

import { revalidatePath } from 'next/cache'
import { supabaseServer } from '@/lib/supabase-server'
import { setGuestName } from '@/lib/identity'
import { songInput, deleteSongInput, formObject, MAX_SONGS_PER_PARTY } from '@/lib/validation'
import { resolveGuest, resolveGuestWrite } from '@/lib/guest-write'
import { logEvent } from '@/lib/events'
import { countsAsGuestFunnel } from '@/lib/funnel'
import { perIpLimit } from '@/lib/rate-limit'
import { failedWrite } from '@/lib/action-errors'
import { after } from 'next/server'
import { notifyHost } from '@/lib/push'
import type { ActionResult } from '@/lib/types'

export async function addSong(formData: FormData): Promise<ActionResult> {
  const parsed = songInput.safeParse(formObject(formData))
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  }
  const limited = await perIpLimit('song', 120, 60 * 1000)
  if (limited) return limited
  const { slug, title, artist, guest_name } = parsed.data

  const guestWrite = await resolveGuestWrite(slug)
  if (!guestWrite.ok) return guestWrite
  const { partyId, token } = guestWrite

  await setGuestName(guest_name)

  const sb = supabaseServer()
  const { count } = await sb
    .from('songs')
    .select('id', { count: 'exact', head: true })
    .eq('party_id', partyId)
  if ((count ?? 0) >= MAX_SONGS_PER_PARTY) {
    return { ok: false, error: 'The playlist is full.' }
  }
  const { error } = await sb.from('songs').insert({
    party_id: partyId,
    title,
    artist: artist ?? null,
    added_by_name: guest_name,
    guest_token: token,
  })
  if (error) return failedWrite('guest', 'songs', error, "Couldn't add the song just now. Please try again.")

  if (await countsAsGuestFunnel(slug, partyId)) {
    // Tell the owner's phone (push.ts) — after the response, and only for real guest
    // activity: `counts` is the same exclusion as the funnel event (not the host, not demo).
    after(() => notifyHost(partyId, 'song', guest_name))
    await logEvent({ name: 'song_added', party_id: partyId, guest_token: token, props: { title } })
  }
  revalidatePath(`/p/${slug}`)
  return { ok: true }
}

export async function deleteSong(formData: FormData): Promise<ActionResult> {
  const parsed = deleteSongInput.safeParse(formObject(formData))
  if (!parsed.success) return { ok: false, error: 'Invalid input' }
  // Shares the song per-IP throttle: removing a song is the same write surface.
  const limited = await perIpLimit('song', 120, 60 * 1000)
  if (limited) return limited
  const { slug, song_id } = parsed.data

  // Removing your own row: a guest the host removed may still do this (resolveGuest).
  const guest = await resolveGuest(slug)
  if (!guest.ok) return guest
  const { partyId, token } = guest

  const sb = supabaseServer()
  // Guests may delete only their own song (token match, scoped to this party).
  // 0 rows matched means it isn't theirs (or is already gone): say so, rather
  // than answer ok for a delete that did nothing.
  const { data: removed, error } = await sb
    .from('songs')
    .delete()
    .eq('id', song_id)
    .eq('party_id', partyId)
    .eq('guest_token', token)
    .select('id')
  if (error) return failedWrite('guest', 'songs', error, "Couldn't remove the song just now. Please try again.")
  if (!removed?.length) return { ok: false, error: "That song isn't yours to remove" }

  revalidatePath(`/p/${slug}`)
  return { ok: true }
}
