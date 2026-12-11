'use server'

import { revalidatePath } from 'next/cache'
import { verifyHostBySlug, hostGuard } from '@/lib/parties'
import { getSignedInHost } from '@/lib/host-session'
import { setHostCookie } from '@/lib/identity'
import * as ops from '@/lib/ops/host'
import { runHostAction } from '@/lib/ops/host-action'
import { perIpLimit } from '@/lib/rate-limit'
import type { ActionResult } from '@/lib/types'

// Each host action is the Server Action adapter for one op in src/lib/ops/host.ts
// (runHostAction: hostGuard, the op, revalidateHost); the app's routes are the
// other adapter, so the two doors share one copy of every rule. hostGuard re-derives
// party_id server-side from the capability — never trust the client — and lives in
// src/lib/parties.ts so it can't become a POST-able action.

// Called from a client effect on the host page so return visits (via the host link)
// re-drop the httpOnly host cookie — render can't set cookies, but an action can.
export async function ensureHostCookie(slug: string, hostToken: string): Promise<void> {
  const party = await verifyHostBySlug(slug, hostToken)
  if (party) await setHostCookie(party.id, hostToken)
}

export async function hostEditDetails(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.editDetails)
}

export async function hostAddItem(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.addItem)
}

export async function hostSetItemIcon(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.setItemIcon)
}

// "Have we got enough?": an item's amount, the proposal for who's coming, or
// keeping the list as it is.
export async function hostSetItemQty(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.setItemQty)
}

export async function hostApplyEnough(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.applyEnough)
}

export async function hostKeepAsIs(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.keepAsIs)
}

// "Add to list" on the food-needs summary.
export async function hostAddFoodItem(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.addFoodItem)
}

export async function hostRemoveItem(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.removeItem)
}

export async function hostSetPayment(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.setPayment)
}

export async function hostSetGuestList(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.setGuestList)
}

export async function hostSetRemindNextYear(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.setRemindNextYear)
}

// "Your turn next": the old host passes the party on or removes the next party's
// link; the new host says whether the old party's page may link to theirs.
export async function hostSetPassOn(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.setPassOn)
}

export async function hostSetShowOnPrevious(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.setShowOnPrevious)
}

export async function hostHideNextParty(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.hideNextParty)
}

// "Find the date": the host offers or removes a date, picks one, or reopens the vote.
export async function hostAddDateOption(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.addDateOption)
}

export async function hostRemoveDateOption(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.removeDateOption)
}

export async function hostPickDate(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.pickDate)
}

export async function hostReopenDateVote(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.reopenDateVote)
}

export async function postAnnouncement(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.postAnnouncement)
}

export async function deleteAnnouncement(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.deleteAnnouncement)
}

export async function hostDeleteClaim(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.deleteClaim)
}

export async function hostReassignClaim(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.reassignClaim)
}

export async function hostDeleteSong(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.deleteSong)
}

export async function hostSetCover(fd: FormData): Promise<ActionResult> {
  // Every upload is a full image decode; the op adds its own per-party limit.
  const limited = await perIpLimit('cover', ops.COVER_UPLOADS_PER_IP_PER_HOUR, 60 * 60 * 1000)
  if (limited) return limited
  // The File is read directly: formObject() drops non-string entries.
  return runHostAction(fd, (ctx) => ops.setCover(ctx, fd.get('cover')))
}

export async function hostRemoveCover(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.removeCover)
}

export async function hostDeleteRsvp(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.deleteRsvp)
}

// Moderation: remove a guest (every row of theirs, their photo files) and block them
// from writing to this party again (ops.removeGuest).
export async function hostRemoveGuest(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.removeGuest)
}

// Permanent party deletion (ops.deleteParty). Its own adapter rather than
// runHostAction: only the guest page is refreshed, since re-rendering the dashboard
// this was posted from would render a party that no longer exists.
export async function hostDeleteParty(fd: FormData): Promise<ActionResult> {
  const g = await hostGuard(fd)
  if (!g.ok) return g
  const res = await ops.deleteParty({ partyId: g.partyId, slug: g.slug, hostToken: g.hostToken, signedInHost: getSignedInHost })
  if (res.ok) revalidatePath(`/p/${g.slug}`)
  return res
}

export async function hostDeletePhoto(fd: FormData): Promise<ActionResult> {
  return runHostAction(fd, ops.deletePhoto)
}
