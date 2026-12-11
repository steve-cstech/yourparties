'use server'

import { revalidatePath } from 'next/cache'
import { supabaseServer } from '@/lib/supabase-server'
import { setGuestName } from '@/lib/identity'
import { claimInput, unclaimInput, updateClaimInput, formObject } from '@/lib/validation'
import { resolveGuest, resolveGuestWrite } from '@/lib/guest-write'
import { logEvent } from '@/lib/events'
import { countsAsGuestFunnel } from '@/lib/funnel'
import { perIpLimit } from '@/lib/rate-limit'
import { failedWrite } from '@/lib/action-errors'
import { after } from 'next/server'
import { getGuestName } from '@/lib/identity'
import { notifyHost } from '@/lib/push'
import type { ActionResult } from '@/lib/types'

type ClaimRpcResult = { ok: boolean; reason?: string; remaining?: number }

const notEnoughLeft = (res: ClaimRpcResult) => `Only ${res.remaining ?? 0} left`

export async function claimItem(formData: FormData): Promise<ActionResult> {
  const parsed = claimInput.safeParse(formObject(formData))
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  }
  // Basic per-IP throttle: 120 claims/min.
  const limited = await perIpLimit('claim', 120, 60 * 1000)
  if (limited) return limited
  const { slug, item_id, qty, guest_name } = parsed.data

  const guestWrite = await resolveGuestWrite(slug)
  if (!guestWrite.ok) return guestWrite
  const { partyId, token } = guestWrite

  await setGuestName(guest_name)

  const sb = supabaseServer()
  const { data, error } = await sb.rpc('claim_item', {
    p_item_id: item_id,
    p_party_id: partyId,
    p_guest_token: token,
    p_guest_name: guest_name,
    p_qty: qty,
  })
  // The RPC returns business results in `data`; `error` is transport or SQL failure.
  if (error) return failedWrite('guest', 'claims', error, "Couldn't claim that just now. Please try again.")

  const res = data as ClaimRpcResult | null
  if (!res?.ok) {
    const msg =
      res?.reason === 'not_enough_left'
        ? notEnoughLeft(res)
        : res?.reason === 'item_not_found'
          ? 'That item is no longer on the list'
          : 'Could not claim that'
    return { ok: false, error: msg }
  }

  if (await countsAsGuestFunnel(slug, partyId)) {
    // Tell the owner's phone (push.ts) — after the response, and only for real guest
    // activity: `counts` is the same exclusion as the funnel event (not the host, not demo).
    after(() => notifyHost(partyId, 'claim', guest_name))
    await logEvent({ name: 'guest_claimed', party_id: partyId, guest_token: token, props: { item_id, qty } })
  }
  revalidatePath(`/p/${slug}`)
  return { ok: true }
}

export async function unclaimItem(formData: FormData): Promise<ActionResult> {
  const parsed = unclaimInput.safeParse(formObject(formData))
  if (!parsed.success) return { ok: false, error: 'Invalid input' }
  // Shares the claim per-IP throttle: removing a claim is the same write surface.
  const limited = await perIpLimit('claim', 120, 60 * 1000)
  if (limited) return limited
  const { slug, claim_id } = parsed.data

  // Removing your own row: a guest the host removed may still do this (resolveGuest).
  const guest = await resolveGuest(slug)
  if (!guest.ok) return guest
  const { partyId, token } = guest

  const sb = supabaseServer()
  // Look up item_id/qty for the event before the row is gone.
  const { data: claimRow } = await sb
    .from('claims')
    .select('item_id, qty')
    .eq('id', claim_id)
    .eq('party_id', partyId)
    .maybeSingle()

  const { data, error } = await sb.rpc('unclaim_item', {
    p_claim_id: claim_id,
    p_party_id: partyId,
    p_guest_token: token,
    p_is_host: false,
  })
  if (error) return failedWrite('guest', 'claims', error, "Couldn't remove that just now. Please try again.")
  const res = data as { ok: boolean } | null
  if (!res?.ok) return { ok: false, error: "Could not remove that (is it yours?)" }

  if (await countsAsGuestFunnel(slug, partyId)) {
    await logEvent({
      name: 'guest_unclaimed',
      party_id: partyId,
      guest_token: token,
      props: { item_id: claimRow?.item_id ?? null, qty: claimRow?.qty ?? null },
    })
  }
  revalidatePath(`/p/${slug}`)
  return { ok: true }
}

// Quantity edit on a claim the guest already holds — one RPC (update_claim,
// 0020), never unclaim+claim: two round trips would leave a window where the
// item shows as open and another guest can take the space.
export async function updateClaim(formData: FormData): Promise<ActionResult> {
  const parsed = updateClaimInput.safeParse(formObject(formData))
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  }
  // Shares the claim per-IP throttle: an edit row is the same write surface.
  const limited = await perIpLimit('claim', 120, 60 * 1000)
  if (limited) return limited
  const { slug, claim_id, qty } = parsed.data

  const guestWrite = await resolveGuestWrite(slug)
  if (!guestWrite.ok) return guestWrite
  const { partyId, token } = guestWrite

  const sb = supabaseServer()
  const { data, error } = await sb.rpc('update_claim', {
    p_claim_id: claim_id,
    p_party_id: partyId,
    p_guest_token: token,
    p_qty: qty,
  })
  if (error) return failedWrite('guest', 'claims', error, "Couldn't update that just now. Please try again.")

  const res = data as
    | (ClaimRpcResult & { item_id?: string; from_qty?: number })
    | null
  if (!res?.ok) {
    const msg =
      res?.reason === 'not_enough_left'
        ? notEnoughLeft(res)
        : res?.reason === 'not_found_or_not_owner'
          ? "That's not yours to change"
          : res?.reason === 'bad_qty'
            ? 'Pick at least 1'
            : 'Could not update that'
    return { ok: false, error: msg }
  }

  if (await countsAsGuestFunnel(slug, partyId)) {
    // No name in this form: the one the guest last used (read here, not in after()).
    const name = (await getGuestName()) ?? ''
    after(() => notifyHost(partyId, 'claim_updated', name))
    await logEvent({
      name: 'guest_claim_updated',
      party_id: partyId,
      guest_token: token,
      props: { item_id: res.item_id ?? null, from: res.from_qty ?? null, to: qty },
    })
  }
  revalidatePath(`/p/${slug}`)
  return { ok: true }
}
