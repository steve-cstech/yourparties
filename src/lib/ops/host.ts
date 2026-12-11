import 'server-only'
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { supabaseServer } from '../supabase-server'
import { setRemindNextYear as setOwnerRemindNextYear } from '../parties'
import type { SignedInHost } from '../host-auth'
import {
  hostEditInput,
  hostAddItemInput,
  hostSetItemIconInput,
  hostSetItemQtyInput,
  hostAddFoodItemInput,
  hostReassignClaimInput,
  MAX_ITEMS_PER_PARTY,
  validatePaymentUrl,
  hostPaymentInput,
  parsePoundsToPence,
  PAYMENT_LINK_HINT,
  announcementInput,
  deleteAnnouncementInput,
} from '../validation'
import { MAX_ANNOUNCEMENTS_PER_PARTY, MAX_DATE_OPTIONS } from '../limits'
import { parseDateOption } from '../date-vote'
import { emailAnnouncement, announcementNotice } from '../announcements'
import {
  bucketPathFromUrl,
  COVER_BUCKET,
  deletePartyWithFiles,
  deleteGuestPhotosWithFiles,
  deletePhotoWithFile,
  uploadImageSet,
} from '../storage'
import { prepareUpload } from '../image'
import { imageObjectPaths, markedPath } from '../image-variants'
import { DEFAULT_TZ, isPartyOver, partyStartToUtc } from '../datetime'
import { guessItemIcon } from '../item-icons'
import { enoughView } from '../enough-view'
import { DIETARY_ITEM_NAMES, foodItemQty } from '../dietary'
import { foodNeedCount } from '../food-needs'
import { logEvent } from '../events'
import { reportError } from '../monitoring'
import { failedWrite } from '../action-errors'
import { newGuestToken, SLUG_PATTERN } from '../tokens'
import { rateLimit } from '../rate-limit'
import type { ActionResult } from '../types'

// The host operations, one copy each, shared by every door: the Server Actions
// (src/actions/host.ts, through runHostAction) and the app's routes.
// Each op runs for a party the caller has ALREADY proved they host, so it takes the
// guard's server-derived party id and never a client-supplied one; a client row id
// is only ever used together with ctx.partyId, which is what blocks cross-party
// IDOR. Ops read no request state (no cookies, no headers): the adapter supplies
// the context and the fields, and refreshes the pages after.

export interface HostCtx {
  partyId: string
  slug: string
  // '' when the capability was the owner's session rather than the host link.
  hostToken: string
  // The signed-in host, looked up only by the op that needs it (remind-next-year):
  // the web reads the session cookie, the app its bearer.
  signedInHost: () => Promise<SignedInHost | null>
}

// The request's fields as the web form posts them: strings, '' already mapped to
// undefined by formObject. The app sends the same names and string values, so both
// doors go through the same schemas below.
export type HostFields = Record<string, string | undefined>

export type HostOp = (ctx: HostCtx, fields: HostFields) => Promise<ActionResult>

const invalid = (e: z.ZodError): ActionResult => ({ ok: false, error: e.issues[0]?.message ?? 'Invalid input' })

// A client row id (item, claim, song, RSVP, photo) must be a uuid before it reaches
// a query: anything else is refused as invalid input rather than becoming a database
// error that would be reported as a failure.
const ROW_ID = z.string().uuid()
const rowId = (v: string | undefined): string | null => (ROW_ID.safeParse(v).success ? (v as string) : null)

const failed = (op: string, err: unknown, message: string) => failedWrite('host-ops', op, err, message)

/** Refresh the guest page and both dashboard routes after a host write. */
export function revalidateHost(slug: string, hostToken: string) {
  revalidatePath(`/p/${slug}`)
  // Both dashboard routes must refresh: the session-only /p/{slug}/host
  // (hostToken empty there) and the host-link route.
  revalidatePath(`/p/${slug}/host`)
  if (hostToken) revalidatePath(`/p/${slug}/host/${hostToken}`)
}

// ---- party settings ----

export async function editDetails(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const parsed = hostEditInput.safeParse(fields)
  if (!parsed.success) return invalid(parsed.error)
  const i = parsed.data
  const sb = supabaseServer()
  const FAILED = "Couldn't save the details. Please try again."
  // The party's saved zone, and the zone this save reads the typed time in: the one
  // posted with the form (the host changed it), else the saved one. A changed zone keeps
  // the typed time and moves the real moment ("it's 8pm in Barcelona").
  const { data: saved, error: savedError } = await sb
    .from('parties')
    .select('starts_at, time_zone')
    .eq('id', ctx.partyId)
    .single()
  if (savedError) return failed('editDetails', savedError, FAILED)
  const savedRow = saved as { starts_at: string | null; time_zone: string | null }
  const savedZone = savedRow.time_zone ?? DEFAULT_TZ
  const zone = i.time_zone ?? savedZone
  const zoneChanged = zone !== savedZone
  // Naive wall-clock from the datetime-local input, read in that zone → UTC.
  // Null-safe (never throws on garbage), matching the create path.
  const startsAt = partyStartToUtc(i.starts_at, zone)
  // "Find the date": on a party with dates to vote on, an empty date field leaves the
  // date alone — a picked date isn't blanked by saving the other details, and an open
  // vote stays open. Going back to the vote is its own op (reopenDateVote).
  let keepDate = false
  if (!startsAt) {
    const { count, error: countError } = await sb
      .from('date_options')
      .select('id', { count: 'exact', head: true })
      .eq('party_id', ctx.partyId)
    if (countError) return failed('editDetails', countError, FAILED)
    keepDate = (count ?? 0) > 0
  }
  // A changed zone first (set_party_time_zone, 0043): it moves the party's own moment and
  // every offered date to the same typed time in the new zone, in one transaction and
  // only if the zone is still the one read above. The typed time posted below then
  // replaces the party's moment, as for any edit; an empty field on a party with dates
  // to vote on keeps the moved one.
  if (zoneChanged) {
    const { data: changed, error: zoneError } = await sb.rpc('set_party_time_zone', {
      p_party_id: ctx.partyId,
      p_from: savedRow.time_zone,
      p_to: zone,
    })
    if (zoneError) return failed('editDetails', zoneError, FAILED)
    if (changed !== true) return { ok: false, error: 'The time zone was just changed elsewhere. Reload and try again.' }
  }
  const { error } = await sb
    .from('parties')
    .update({
      title: i.title,
      // Blank clears it, and the guest page falls back to the title-derived guess.
      host_name: i.host_name || null,
      ...(keepDate ? {} : { starts_at: startsAt }),
      location_text: i.location_text ?? null,
      headcount_est: i.headcount_est ?? null,
      vibe: i.vibe ?? null,
    })
    .eq('id', ctx.partyId)
  if (error) return failed('editDetails', error, FAILED)
  return { ok: true }
}

// One "Chipping in" form saves both fields: the validated payment link and the
// total the per-person suggestion is derived from. An empty link clears it, an empty
// total clears that — so a host can remove either without losing the other.
export async function setPayment(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const parsed = hostPaymentInput.safeParse(fields)
  if (!parsed.success) return invalid(parsed.error)
  const cost = parsePoundsToPence(parsed.data.cost_total)
  if (!cost.ok) return { ok: false, error: 'Enter the total as a number, e.g. 40 or 40.50.' }
  const raw = parsed.data.payment_url ?? ''
  let paymentUrl: string | null = null
  if (raw.trim() !== '') {
    const v = validatePaymentUrl(raw)
    if (!v.ok) return { ok: false, error: `Link rejected. Use ${PAYMENT_LINK_HINT}.` }
    paymentUrl = v.url
  }
  const { error } = await supabaseServer()
    .from('parties')
    .update({ payment_url: paymentUrl, cost_total_pence: cost.pence })
    .eq('id', ctx.partyId)
  if (error) return failed('setPayment', error, "Couldn't save the chip-in details. Please try again.")
  return { ok: true }
}

// Guest-list visibility. The toggle posts an explicit 'true'/'false' rather than
// relying on checkbox presence, so "off" is written deliberately, never by omission.
export async function setGuestList(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const visible = fields.guest_list_visible === 'true'
  const { error } = await supabaseServer()
    .from('parties')
    .update({ guest_list_visible: visible })
    .eq('id', ctx.partyId)
  if (error) return failed('setGuestList', error, "Couldn't change who can see the guest list. Please try again.")
  return { ok: true }
}

// "Email me in 11 months so I can host this again." The email goes to the OWNER's
// account address, so consent must be the owner's: the guard scopes the party, but a
// host link alone (forwarded to a co-host, say) must not opt the owner's address in.
// setRemindNextYear puts owner_id in the WHERE, so this fails closed.
export async function setRemindNextYear(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const host = await ctx.signedInHost()
  if (!host) return { ok: false, error: 'Sign in to the account this party is saved to first.' }
  const on = fields.remind_next_year === 'true'
  if (!(await setOwnerRemindNextYear(ctx.partyId, host.id, on))) {
    return { ok: false, error: 'Only the account this party is saved to can set this, and it needs a date.' }
  }
  return { ok: true }
}

// ---- "Your turn next" ----

// The old party's host passes it on (or stops): while on, a guest's via=pass_on
// pickup from the party's page is honoured (passOnHonoured). Only once the party is
// over; switching it off is always allowed. Turning it on again keeps the first time.
export async function setPassOn(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const on = fields.pass_on === 'true'
  const sb = supabaseServer()
  if (!on) {
    const { error } = await sb.from('parties').update({ pass_on_at: null }).eq('id', ctx.partyId)
    if (error) return failed('setPassOn', error, "Couldn't stop passing it on. Please try again.")
    return { ok: true }
  }
  const { data: party, error: readError } = await sb.from('parties').select('starts_at').eq('id', ctx.partyId).maybeSingle()
  if (readError || !party) return failed('setPassOn', readError, "Couldn't pass it on. Please try again.")
  if (!isPartyOver(party.starts_at as string | null)) {
    return { ok: false, error: 'You can pass it on once the party is over.' }
  }
  const { error } = await sb
    .from('parties')
    .update({ pass_on_at: new Date().toISOString() })
    .eq('id', ctx.partyId)
    .is('pass_on_at', null)
  if (error) return failed('setPassOn', error, "Couldn't pass it on. Please try again.")
  return { ok: true }
}

// The NEW party's host: may the party it was picked up from link here? Only a party
// that continues another has anything to show; the WHERE says so. Switching it off is
// always allowed. Switching it ON needs the old party to be passed on still, since
// before this pickup was made (its pass_on_at at or before our created_at): a pickup
// linked with the tick off stays linked after the old host hides another and stops
// passing it on (hideNextParty), and must not then be able to appear in its place.
export async function setShowOnPrevious(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const show = fields.show_on_previous === 'true'
  const sb = supabaseServer()
  const notPickedUp = { ok: false as const, error: 'This party wasn’t picked up from another one.' }
  if (show) {
    const { data: me, error: meError } = await sb
      .from('parties')
      .select('continues_party_id, created_at')
      .eq('id', ctx.partyId)
      .maybeSingle()
    if (meError || !me) return failed('setShowOnPrevious', meError, "Couldn't save that. Please try again.")
    if (!me.continues_party_id) return notPickedUp
    const { data: prev, error: prevError } = await sb
      .from('parties')
      .select('pass_on_at')
      .eq('id', me.continues_party_id as string)
      .maybeSingle()
    if (prevError) return failed('setShowOnPrevious', prevError, "Couldn't save that. Please try again.")
    const passedOnAt = prev?.pass_on_at ? new Date(prev.pass_on_at as string).getTime() : null
    if (passedOnAt === null || passedOnAt > new Date(me.created_at as string).getTime()) {
      return { ok: false, error: 'The last party’s host has stopped passing it on, so it can’t link here now.' }
    }
  }
  const { data, error } = await sb
    .from('parties')
    .update({ show_on_previous: show })
    .eq('id', ctx.partyId)
    .not('continues_party_id', 'is', null)
    .select('id')
  if (error) return failed('setShowOnPrevious', error, "Couldn't save that. Please try again.")
  if (!data?.length) return notPickedUp
  return { ok: true }
}

// The OLD party's host removes the link to one next party for good: the party named
// by `next_slug` stops continuing this one (its host can't switch it back on). Only
// that one, so hiding a stranger's pickup never takes a real guest's with it; the
// next shown one (getNextParty) takes its place. Scoped by the guard's party id as
// the one pointed AT, so a slug of a party continuing someone else's matches nothing.
// It also switches passing it on off (this party's pass_on_at, by the same derived
// id), so a guest who made an unwanted one can't simply make another: no new pickup
// is linked, and none linked with the tick off can be switched on (setShowOnPrevious),
// until the host passes it on again. Shown pickups already linked stay.
// The sever goes first, so a refusal (not one of this party's) changes nothing.
export async function hideNextParty(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const nextSlug = fields.next_slug
  if (!nextSlug || !SLUG_PATTERN.test(nextSlug)) return { ok: false, error: 'Invalid input' }
  const sb = supabaseServer()
  const { data, error } = await sb
    .from('parties')
    .update({ continues_party_id: null, show_on_previous: false })
    .eq('continues_party_id', ctx.partyId)
    .eq('guest_slug', nextSlug)
    .select('id')
  if (error) return failed('hideNextParty', error, "Couldn't remove the link. Please try again.")
  if (!data?.length) return { ok: false, error: 'That party doesn’t carry on from yours.' }
  const off = await sb.from('parties').update({ pass_on_at: null }).eq('id', ctx.partyId)
  if (off.error) {
    return failed(
      'hideNextParty',
      off.error,
      'Removed, but passing it on is still on. Please switch it off so nobody else can pick it up.',
    )
  }
  return {
    ok: true,
    notice: 'Removed. Passing it on is now off, so nobody else can pick it up until you switch it back on.',
  }
}

// ---- "Find the date" ----
// The dates guests vote on (date_options, 0041). Every option id from the client is
// uuid-checked and used only with ctx.partyId. Picking writes the party's starts_at
// only while it is null, so two hosts (or two taps) can't both pick.

const DATES_FAILED = "Couldn't change the dates. Please try again."
const NOT_THIS_PARTY = 'That date isn’t on this party.'

// Offer one more date: in the future, not already offered, at most six, and only
// while no date is picked (adding one to a closed vote opens it again).
export async function addDateOption(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const sb = supabaseServer()
  const [partyRes, countRes] = await Promise.all([
    sb.from('parties').select('starts_at, time_zone').eq('id', ctx.partyId).single(),
    sb.from('date_options').select('id', { count: 'exact', head: true }).eq('party_id', ctx.partyId),
  ])
  const readError = partyRes.error ?? countRes.error
  if (readError) return failed('addDateOption', readError, DATES_FAILED)
  const party = partyRes.data as { starts_at: string | null; time_zone: string | null }
  // The typed time is read in the party's own zone.
  const parsed = parseDateOption(fields.starts_at, party.time_zone)
  if (!parsed.ok) return parsed
  if (party.starts_at) {
    return { ok: false, error: 'A date is already set. Reopen the vote to offer more.' }
  }
  // Count then insert: two adds at once could make seven (accepted; the host removes one).
  if ((countRes.count ?? 0) >= MAX_DATE_OPTIONS) return { ok: false, error: 'You can offer up to six dates.' }
  const { error } = await sb.from('date_options').insert({ party_id: ctx.partyId, starts_at: parsed.startsAt })
  if (error?.code === '23505') return { ok: false, error: 'That date is already on the list.' }
  if (error) return failed('addDateOption', error, DATES_FAILED)
  return { ok: true }
}

// Take a date off the list; its votes go with it (cascade). Allowed at any time: a
// picked date stays the party's date even if its option goes.
export async function removeDateOption(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const optionId = rowId(fields.option_id)
  if (!optionId) return { ok: false, error: 'Invalid input' }
  const { data, error } = await supabaseServer()
    .from('date_options')
    .delete()
    .eq('id', optionId)
    .eq('party_id', ctx.partyId)
    .select('id')
  if (error) return failed('removeDateOption', error, DATES_FAILED)
  if (!data?.length) return { ok: false, error: NOT_THIS_PARTY }
  return { ok: true }
}

// Fix the date from one option: starts_at is written from the stored option (never a
// client time), and only while it is still null — the WHERE is the lock, so of two
// picks at once exactly one matches a row.
export async function pickDate(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const optionId = rowId(fields.option_id)
  if (!optionId) return { ok: false, error: 'Invalid input' }
  const sb = supabaseServer()
  const FAILED = "Couldn't set the date. Please try again."
  const { data: options, error: readError } = await sb.from('date_options').select('id, starts_at').eq('party_id', ctx.partyId)
  if (readError) return failed('pickDate', readError, FAILED)
  const option = (options ?? []).find((o) => o.id === optionId) as { id: string; starts_at: string } | undefined
  if (!option) return { ok: false, error: NOT_THIS_PARTY }
  if (new Date(option.starts_at).getTime() <= Date.now()) return { ok: false, error: 'That date has already passed.' }
  const { data, error } = await sb
    .from('parties')
    .update({ starts_at: option.starts_at })
    .eq('id', ctx.partyId)
    .is('starts_at', null)
    .select('id')
  if (error) return failed('pickDate', error, FAILED)
  if (!data?.length) return { ok: false, error: 'A date has already been picked.' }
  const { count } = await sb
    .from('date_votes')
    .select('id', { count: 'exact', head: true })
    .eq('party_id', ctx.partyId)
    .eq('option_id', optionId)
  // Host-side telemetry: did hosts pick the most popular date, and from how many?
  await logEvent({
    name: 'date_picked',
    party_id: ctx.partyId,
    props: { option_votes: count ?? 0, options: (options ?? []).length },
  })
  return { ok: true }
}

// Back to the vote: the party's date goes back to null (the votes were kept), but
// only on a party with dates to vote on and one of them still ahead.
export async function reopenDateVote(ctx: HostCtx): Promise<ActionResult> {
  const sb = supabaseServer()
  const FAILED = "Couldn't reopen the vote. Please try again."
  const { data: options, error: readError } = await sb.from('date_options').select('starts_at').eq('party_id', ctx.partyId)
  if (readError) return failed('reopenDateVote', readError, FAILED)
  if (!options?.length) return { ok: false, error: 'This party has no dates to vote on.' }
  if (!options.some((o) => new Date(o.starts_at as string).getTime() > Date.now())) {
    return { ok: false, error: 'Every date offered has passed. Change the date in Party details instead.' }
  }
  const { error } = await sb.from('parties').update({ starts_at: null }).eq('id', ctx.partyId)
  if (error) return failed('reopenDateVote', error, FAILED)
  return { ok: true }
}

// ---- the bring list ----

export async function addItem(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const parsed = hostAddItemInput.safeParse(fields)
  if (!parsed.success) return invalid(parsed.error)
  const sb = supabaseServer()
  const { count } = await sb
    .from('items')
    .select('id', { count: 'exact', head: true })
    .eq('party_id', ctx.partyId)
  if ((count ?? 0) >= MAX_ITEMS_PER_PARTY) {
    return { ok: false, error: 'This party has too many items already.' }
  }
  const { data: maxRow } = await sb
    .from('items')
    .select('sort')
    .eq('party_id', ctx.partyId)
    .order('sort', { ascending: false })
    .limit(1)
    .maybeSingle()
  const nextSort = ((maxRow?.sort as number | undefined) ?? -1) + 1
  const icon = parsed.data.icon ?? null
  const { error } = await sb.from('items').insert({
    party_id: ctx.partyId,
    name: parsed.data.name,
    qty_needed: parsed.data.qty_needed,
    per_guests: parsed.data.per_guests ?? null,
    icon,
    sort: nextSort,
  })
  if (error) return failed('addItem', error, "Couldn't add the item. Please try again.")
  // Funnel: did the host take the name-based guess or override it? This is the
  // only signal on whether the guessing rules in lib/item-icons.ts earn their
  // keep. Host-side telemetry, so it can never enter a guest denominator.
  const guessed = guessItemIcon(parsed.data.name)
  await logEvent({
    name: 'item_icon_set',
    party_id: ctx.partyId,
    props: { source: 'add', key: icon ?? guessed, matched_guess: icon === null || icon === guessed },
  })
  return { ok: true }
}

// The host's per-row icon picker. Like every other child row, the client's
// item_id is only ever used together with the server-derived party_id — that
// pairing is what blocks a cross-party IDOR.
export async function setItemIcon(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const parsed = hostSetItemIconInput.safeParse(fields)
  if (!parsed.success) return invalid(parsed.error)
  const sb = supabaseServer()
  // The name comes back only to label the funnel event; the write itself is
  // scoped by the derived party_id. A failed lookup is a failure, not "not found".
  const { data: item, error: lookupError } = await sb
    .from('items')
    .select('name')
    .eq('id', parsed.data.item_id)
    .eq('party_id', ctx.partyId)
    .maybeSingle()
  if (lookupError) return failed('setItemIcon', lookupError, "Couldn't change the icon. Please try again.")
  if (!item) return { ok: false, error: 'Item not found' }
  // An absent/blank icon clears back to the name-based guess.
  const icon = parsed.data.icon ?? null
  const { error } = await sb
    .from('items')
    .update({ icon })
    .eq('id', parsed.data.item_id)
    .eq('party_id', ctx.partyId)
  if (error) return failed('setItemIcon', error, "Couldn't change the icon. Please try again.")
  // Clearing to the guess has no key of its own to record, so it isn't logged.
  if (icon) {
    await logEvent({
      name: 'item_icon_set',
      party_id: ctx.partyId,
      props: {
        source: 'row',
        key: icon,
        matched_guess: icon === guessItemIcon(item.name as string),
      },
    })
  }
  return { ok: true }
}

export async function removeItem(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const itemId = rowId(fields.item_id)
  if (!itemId) return { ok: false, error: 'Invalid input' }
  const { error } = await supabaseServer().from('items').delete().eq('id', itemId).eq('party_id', ctx.partyId)
  if (error) return failed('removeItem', error, "Couldn't remove the item. Please try again.")
  return { ok: true }
}

// ---- "Have we got enough?": amounts that follow the headcount ----
// Every amount goes through the set_item_qty RPC (0039), which locks the item row
// as claim_item does and never sets an amount below what guests have claimed.

type SetQtyResult = { ok: boolean; qty_needed?: number; claimed?: number; reason?: string }

const QTY_FAILED = "Couldn't change the amount. Please try again."

// The host edits one item's amount (and, if sent, its rule: a number sets it,
// 'none' clears it, absent leaves it). An amount below what guests have claimed is
// floored there, which is not an error: the notice says so.
export async function setItemQty(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  if (!rowId(fields.item_id)) return { ok: false, error: 'Invalid input' }
  const parsed = hostSetItemQtyInput.safeParse(fields)
  if (!parsed.success) return invalid(parsed.error)
  const { item_id, qty_needed, per_guests } = parsed.data
  const { data, error } = await supabaseServer().rpc('set_item_qty', {
    p_item_id: item_id,
    p_party_id: ctx.partyId,
    p_qty: qty_needed,
    p_per_guests: per_guests ?? null,
    p_set_rule: per_guests !== undefined,
  })
  if (error) return failed('setItemQty', error, QTY_FAILED)
  const res = data as SetQtyResult | null
  if (!res?.ok) {
    if (res?.reason === 'item_not_found') return { ok: false, error: 'Item not found' }
    return failed('setItemQty', new Error(`set_item_qty: ${res?.reason ?? 'no result'}`), QTY_FAILED)
  }
  if (res.qty_needed !== undefined && res.qty_needed > qty_needed) {
    return { ok: true, notice: `Guests have already said they’ll bring ${res.qty_needed}, so it’s set to ${res.qty_needed}.` }
  }
  return { ok: true }
}

const ENOUGH_FAILED = "Couldn't update the list. Please try again."

// "Update list": the host accepts the proposal on their dashboard's card. The
// proposal is worked out again HERE from the party's own replies, items, claims and
// rough headcount
// (enoughView, the same helper the card used), never from numbers the client sends,
// so a stale card can only apply what is true now. Each change goes through
// set_item_qty, so a claim landing meanwhile still floors it. Safe to retry: a second
// run finds the list already matching and changes nothing.
export async function applyEnough(ctx: HostCtx): Promise<ActionResult> {
  const sb = supabaseServer()
  const [partyRes, itemsRes, claimsRes, rsvpsRes] = await Promise.all([
    sb.from('parties').select('headcount_est').eq('id', ctx.partyId).single(),
    sb.from('items').select('id, name, qty_needed, per_guests').eq('party_id', ctx.partyId),
    sb.from('claims').select('item_id, qty').eq('party_id', ctx.partyId),
    sb.from('rsvps').select('status, party_size').eq('party_id', ctx.partyId),
  ])
  const readError = partyRes.error ?? itemsRes.error ?? claimsRes.error ?? rsvpsRes.error
  if (readError) return failed('applyEnough', readError, ENOUGH_FAILED)
  const claims = (claimsRes.data ?? []) as { item_id: string; qty: number }[]
  const items = ((itemsRes.data ?? []) as { id: string; name: string; qty_needed: number; per_guests: number | null }[]).map(
    (it) => ({ ...it, perGuests: it.per_guests, claims: claims.filter((c) => c.item_id === it.id) }),
  )
  const view = enoughView(
    items,
    (rsvpsRes.data ?? []) as { status: 'yes' | 'maybe' | 'no'; party_size: number }[],
    (partyRes.data as { headcount_est: number | null } | null)?.headcount_est,
  )
  if (!view) return { ok: true, notice: 'The list already matches who’s coming.' }

  let updated = 0
  for (const change of view.changes) {
    const { data, error } = await sb.rpc('set_item_qty', {
      p_item_id: change.itemId,
      p_party_id: ctx.partyId,
      p_qty: change.to,
      p_per_guests: null,
      p_set_rule: false,
    })
    if (error) return failed('applyEnough', error, ENOUGH_FAILED)
    const res = data as SetQtyResult | null
    // An item deleted since the read has nothing to update; anything else is a fault.
    if (res?.ok) updated++
    else if (res?.reason !== 'item_not_found') {
      return failed('applyEnough', new Error(`set_item_qty: ${res?.reason ?? 'no result'}`), ENOUGH_FAILED)
    }
  }
  return { ok: true, notice: `Updated ${updated} item${updated === 1 ? '' : 's'} ✓` }
}

// "Keep as is": the host declines the proposal for the listed items by dropping
// their rule, so the card stops asking about them. One comma-joined field (a form
// keeps only the last of a repeated key, and the app's bodies are strings); every id
// is uuid-checked and only ever used with the derived party id.
export async function keepAsIs(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const raw = (fields.item_ids ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  if (raw.length === 0 || raw.length > MAX_ITEMS_PER_PARTY) return { ok: false, error: 'Invalid input' }
  const ids = raw.map(rowId)
  if (ids.some((id) => id === null)) return { ok: false, error: 'Invalid input' }
  const { error } = await supabaseServer()
    .from('items')
    .update({ per_guests: null })
    .eq('party_id', ctx.partyId)
    .in('id', ids as string[])
  if (error) return failed('keepAsIs', error, "Couldn't keep the list as it is. Please try again.")
  return { ok: true }
}

// "Add to list" on the host's food-needs summary: one tap adds the need's item
// ("Vegetarian option") sized to how many guests still coming ticked it — except a
// health or belief need, added as one (foodItemQty: the list is public, and a count
// of those ticks would all but name the guest) — marked as
// covering that need (items.covers) so the summary shows it as on the list. Only the
// need's key comes from the client; the name and amount are worked out here from the
// party's own replies. A need that already has an item is refused rather than added
// twice — the host changes that item's amount on the bring list instead. (Two taps
// racing past the check could both add one; the dashboard's busy key stops a double
// tap, and a duplicate is the host's to remove.)
export async function addFoodItem(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const parsed = hostAddFoodItemInput.safeParse(fields)
  if (!parsed.success) return invalid(parsed.error)
  const { need } = parsed.data
  const sb = supabaseServer()
  const FAILED = "Couldn't add it to the list. Please try again."
  const [itemsRes, rsvpsRes] = await Promise.all([
    sb.from('items').select('name, sort, covers').eq('party_id', ctx.partyId),
    sb.from('rsvps').select('status, dietary').eq('party_id', ctx.partyId),
  ])
  const readError = itemsRes.error ?? rsvpsRes.error
  if (readError) return failed('addFoodItem', readError, FAILED)
  const items = (itemsRes.data ?? []) as { name: string; sort: number; covers: string | null }[]
  const existing = items.find((it) => it.covers === need)
  if (existing) return { ok: false, error: `Already on the list: ${existing.name}.` }
  const count = foodNeedCount((rsvpsRes.data ?? []) as { status: 'yes' | 'maybe' | 'no'; dietary: string[] }[], need)
  if (count === 0) return { ok: false, error: 'No guest coming has asked for that.' }
  if (items.length >= MAX_ITEMS_PER_PARTY) return { ok: false, error: 'This party has too many items already.' }
  const { error } = await sb.from('items').insert({
    party_id: ctx.partyId,
    name: DIETARY_ITEM_NAMES[need],
    qty_needed: foodItemQty(need, count),
    covers: need,
    icon: null,
    sort: Math.max(-1, ...items.map((it) => it.sort)) + 1,
  })
  if (error) return failed('addFoodItem', error, FAILED)
  return { ok: true }
}

// ---- announcements ----

export async function postAnnouncement(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const parsed = announcementInput.safeParse({ ...fields, slug: ctx.slug })
  if (!parsed.success) return invalid(parsed.error)
  const sb = supabaseServer()
  const { count } = await sb
    .from('announcements')
    .select('id', { count: 'exact', head: true })
    .eq('party_id', ctx.partyId)
  if ((count ?? 0) >= MAX_ANNOUNCEMENTS_PER_PARTY) {
    return { ok: false, error: 'This party has reached its announcement limit. Delete an old one first.' }
  }
  const { data, error } = await sb
    .from('announcements')
    .insert({ party_id: ctx.partyId, body: parsed.data.body })
    .select('id')
    .maybeSingle()
  if (error) return failed('postAnnouncement', error, "Couldn't post the update. Please try again.")
  // Email the opted-in guests unless the host unticked the box. A ticked checkbox
  // posts 'on' and an unticked one posts nothing, so only 'on' sends: any other value
  // (an app sending 'false', say) must never mean "email them". Best-effort: the
  // announcement is already posted and emailAnnouncement swallows its own failures,
  // so a mail-provider blip can't turn a successful post into an error. The host is
  // told how many guests it reached (a notice, which both dashboards show).
  if (data?.id && fields.email_guests === 'on') {
    const notice = announcementNotice(await emailAnnouncement(ctx.partyId, ctx.slug, data.id as string, parsed.data.body))
    if (notice) return { ok: true, notice }
  }
  return { ok: true }
}

export async function deleteAnnouncement(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const parsed = deleteAnnouncementInput.safeParse({ ...fields, slug: ctx.slug })
  if (!parsed.success) return { ok: false, error: 'Invalid input' }
  const { error } = await supabaseServer()
    .from('announcements')
    .delete()
    // The client id is only ever used together with the derived party_id — the guard
    // that stops one host deleting another party's update.
    .eq('id', parsed.data.announcement_id)
    .eq('party_id', ctx.partyId)
  if (error) return failed('deleteAnnouncement', error, "Couldn't delete the update. Please try again.")
  return { ok: true }
}

// ---- guests' rows ----

export async function deleteClaim(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const claimId = rowId(fields.claim_id)
  if (!claimId) return { ok: false, error: 'Invalid input' }
  // Party-scoped (p_party_id = ctx.partyId, the verified host's own party) so a
  // claim_id from another party can't be deleted; p_is_host bypasses only the
  // per-guest ownership check, not the party scope.
  const { error } = await supabaseServer().rpc('unclaim_item', {
    p_claim_id: claimId,
    p_party_id: ctx.partyId,
    p_guest_token: '',
    p_is_host: true,
  })
  if (error) return failed('deleteClaim', error, "Couldn't remove the claim. Please try again.")
  return { ok: true }
}

// Ownership moves with the name: the claim becomes the named guest's — the token
// of their RSVP on this party — or nobody's, with a fresh token, when no guest of
// that name has RSVPed. The guest who first made it stops seeing it as "yours" and
// can no longer resize or unclaim it, and the roster (grouped by token) shows it
// under the new name with no guesswork. If two guests (two tokens) have replied
// under that exact name, which one is meant can't be told, so nothing moves: handing
// it to the wrong Sam would let them resize or unclaim it. The known limit: a guest
// who takes a name BEFORE the real person replies still gets an item moved to it.
export async function reassignClaim(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const parsed = hostReassignClaimInput.safeParse({ claim_id: fields.claim_id ?? '', guest_name: fields.guest_name ?? '' })
  if (!parsed.success) return invalid(parsed.error)
  const { claim_id, guest_name } = parsed.data
  const sb = supabaseServer()
  const { data: rsvps, error: lookupError } = await sb
    .from('rsvps')
    .select('guest_token')
    .eq('party_id', ctx.partyId)
    .eq('guest_name', guest_name)
    .limit(2)
  if (lookupError) return failed('reassignClaim', lookupError, "Couldn't change the name. Please try again.")
  if ((rsvps?.length ?? 0) > 1) {
    return {
      ok: false,
      error: `Two guests have replied as \u201c${guest_name}\u201d. Ask one of them to change their name, then try again.`,
    }
  }
  const guest_token = (rsvps?.[0]?.guest_token as string | undefined) ?? newGuestToken()
  const { error } = await sb.from('claims').update({ guest_name, guest_token }).eq('id', claim_id).eq('party_id', ctx.partyId)
  if (error) return failed('reassignClaim', error, "Couldn't change the name. Please try again.")
  return { ok: true }
}

export async function deleteSong(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const songId = rowId(fields.song_id)
  if (!songId) return { ok: false, error: 'Invalid input' }
  const { error } = await supabaseServer().from('songs').delete().eq('id', songId).eq('party_id', ctx.partyId)
  if (error) return failed('deleteSong', error, "Couldn't remove the song. Please try again.")
  return { ok: true }
}

export async function deleteRsvp(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const rsvpId = rowId(fields.rsvp_id)
  if (!rsvpId) return { ok: false, error: 'Invalid input' }
  const { error } = await supabaseServer().from('rsvps').delete().eq('id', rsvpId).eq('party_id', ctx.partyId)
  if (error) return failed('deleteRsvp', error, "Couldn't remove the RSVP. Please try again.")
  return { ok: true }
}

// Host takedown for the guest photo wall. The guest-facing deletePhoto only lets an
// uploader remove their own; the host owns the party and must be able to remove
// anything on it (0006_photos.sql documents exactly this: "owner can delete own;
// host can delete any"). Same choke point as every other host op — the client's
// photo_id is only ever used together with ctx.partyId, which is what blocks
// cross-party deletion.
export async function deletePhoto(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const photoId = rowId(fields.photo_id)
  if (!photoId) return { ok: false, error: 'Invalid input' }
  const res = await deletePhotoWithFile(supabaseServer(), { partyId: ctx.partyId, photoId })
  if (!res.ok) {
    // not_found and files carry readable messages already (deletePhotoWithFile reports
    // a storage failure itself); a row error is the database's.
    return res.reason === 'row'
      ? failed('deletePhoto', res.error, "Couldn't remove the photo. Please try again.")
      : { ok: false, error: res.error }
  }
  return { ok: true }
}

// Removing a guest (moderation): every row of theirs on this party goes, and their
// per-party token is blocked, so resolveGuestWrite refuses anything they post after.
// The host picks any one of their rows; the guest is that row's guest_token, read
// with ctx.partyId, so a row id from another party matches nothing.
const REMOVE_GUEST_ROWS = [
  ['rsvp_id', 'rsvps'],
  ['claim_id', 'claims'],
  ['song_id', 'songs'],
  ['photo_id', 'photos'],
  ['vote_id', 'date_votes'],
] as const
const REMOVE_GUEST_FAILED = "Couldn't remove that guest. Please try again."

export async function removeGuest(ctx: HostCtx, fields: HostFields): Promise<ActionResult> {
  const given = REMOVE_GUEST_ROWS.filter(([key]) => fields[key] !== undefined)
  if (given.length !== 1) return { ok: false, error: 'Invalid input' }
  const [key, table] = given[0]
  const id = rowId(fields[key])
  if (!id) return { ok: false, error: 'Invalid input' }

  const sb = supabaseServer()
  const { data: row, error: lookupError } = await sb
    .from(table)
    .select('guest_token')
    .eq('id', id)
    .eq('party_id', ctx.partyId)
    .maybeSingle()
  if (lookupError) return failed('removeGuest', lookupError, REMOVE_GUEST_FAILED)
  if (!row) return { ok: false, error: 'That guest is no longer on this party' }
  const token = row.guest_token as string | null
  if (!token) return { ok: false, error: 'This was added by the host' }

  // The block goes in FIRST, so nothing the guest starts after it can land (a write
  // already past resolveGuestWrite can still commit; addPhoto re-checks after its slow
  // upload, so that window is milliseconds). If a later step fails, their remaining
  // rows survive and the host can retry from any of them (the upsert ignores the
  // block that is already there). The order after it keeps a row id to retry from:
  // photos, claims, songs, date votes, and the RSVP last.
  const { error: blockError } = await sb
    .from('party_guest_blocks')
    .upsert({ party_id: ctx.partyId, guest_token: token }, { onConflict: 'party_id,guest_token', ignoreDuplicates: true })
  if (blockError) return failed('removeGuest', blockError, REMOVE_GUEST_FAILED)

  // Photos, files first (a public file is never left without its row).
  const photos = await deleteGuestPhotosWithFiles(sb, { partyId: ctx.partyId, guestToken: token })
  if (!photos.ok) {
    // A storage failure is reported inside the helper; a row error isn't.
    return photos.reason === 'files' ? { ok: false, error: REMOVE_GUEST_FAILED } : failed('removeGuest', photos.error, REMOVE_GUEST_FAILED)
  }

  for (const t of ['claims', 'songs', 'date_votes', 'rsvps'] as const) {
    const { error } = await sb.from(t).delete().eq('party_id', ctx.partyId).eq('guest_token', token)
    if (error) return failed('removeGuest', error, REMOVE_GUEST_FAILED)
  }
  return { ok: true }
}

// ---- the cover ----

const COVER_FAILED = "Couldn't save the cover. Please try again."
const COVER_REMOVE_FAILED = "Couldn't remove the cover. Please try again."
const COVER_CHANGED = 'The cover was changed at the same moment. Refresh and try again.'
const HOUR = 60 * 60 * 1000
// Per party, on top of each door's per-IP limit: every upload is a full decode and
// re-encode, and party creation needs no login.
export const COVER_UPLOADS_PER_PARTY_PER_HOUR = 20
export const COVER_UPLOADS_PER_IP_PER_HOUR = 30
const COVER_TOO_MANY = 'Too many cover uploads. Try again in a bit.'

// `file` is the raw upload (a File from the form). prepareUpload strips EXIF/GPS
// from the public file, proves the bytes decode and makes the smaller copies;
// nothing else may be uploaded.
export async function setCover(ctx: HostCtx, file: unknown): Promise<ActionResult> {
  if (!(await rateLimit(`cover:party:${ctx.partyId}`, COVER_UPLOADS_PER_PARTY_PER_HOUR, HOUR))) {
    return { ok: false, error: COVER_TOO_MANY }
  }
  const img = await prepareUpload(file, 'cover')
  if (!img.ok) return img
  const sb = supabaseServer()

  // Read the current cover up front so we can delete it after the swap succeeds.
  // A failed read stops here: without it the old object would never be cleaned up.
  const { data: current, error: lookupError } = await sb
    .from('parties')
    .select('cover_image_url')
    .eq('id', ctx.partyId)
    .maybeSingle()
  if (lookupError) return failed('setCover', lookupError, COVER_FAILED)
  const prevUrl = (current as { cover_image_url?: string | null } | null)?.cover_image_url ?? null
  const prevPath = bucketPathFromUrl(prevUrl, COVER_BUCKET)

  // Upload the whole set first, then point the row at it, THEN delete the old set.
  // Ordering it this way means a failure can only ever leave the just-deleted-anyway
  // old set — never an unreferenced new one. uploadImageSet stores every object or
  // none, so no row is written until the original and all its variants are in the
  // bucket. A fresh randomized filename also dodges CDN cache staleness on replace.
  const path = markedPath(`${ctx.partyId}/cover-${randomUUID()}`)
  const stored = await uploadImageSet(sb, COVER_BUCKET, path, img)
  if (!stored.ok) return failed('setCover', stored.error, COVER_FAILED)

  const publicUrl = sb.storage.from(COVER_BUCKET).getPublicUrl(path).data.publicUrl
  // Only if the row still names the cover read above. Two overlapping uploads (or an
  // upload racing a remove or the legacy-cover backfill) would otherwise both store
  // a set and only the last would be recorded, leaving the others public with
  // nothing pointing at them and no button that can remove them.
  const swap = sb.from('parties').update({ cover_image_url: publicUrl }).eq('id', ctx.partyId)
  const { data: updated, error } = await (prevUrl === null
    ? swap.is('cover_image_url', null)
    : swap.eq('cover_image_url', prevUrl)
  ).select('id')
  if (error || !updated?.length) {
    // Nothing references the new set — the cover changed since it was read, or the
    // party was deleted between the guard and this update (another tab) — so take
    // all of it back rather than leave public files nothing points at.
    await sb.storage.from(COVER_BUCKET).remove(stored.paths)
    if (error) return failed('setCover', error, COVER_FAILED)
    const { data: still, error: stillError } = await sb.from('parties').select('id').eq('id', ctx.partyId).maybeSingle()
    if (stillError) return failed('setCover', stillError, COVER_FAILED)
    return { ok: false, error: still ? COVER_CHANGED : 'Not found' }
  }

  // Best-effort cleanup of the replaced object (the row no longer references it).
  // The new cover is live either way, so a failure here is reported, not returned.
  // The whole old set goes in one call: the original and any variants it has.
  if (prevPath && prevPath !== path) {
    const { error: oldErr } = await sb.storage.from(COVER_BUCKET).remove(imageObjectPaths(prevPath, 'cover'))
    if (oldErr) reportError('host-ops', 'removing the replaced cover failed', { err: oldErr, throttle: 'host-ops:setCover-old' })
  }
  return { ok: true }
}

// File FIRST, as deletePhotoWithFile: a failure anywhere stops with the row still
// pointing at the file, so the host can retry. The reverse would leave a public
// file nothing references — still served, invisible to every remove button.
export async function removeCover(ctx: HostCtx): Promise<ActionResult> {
  const sb = supabaseServer()
  const { data: current, error: lookupError } = await sb
    .from('parties')
    .select('cover_image_url')
    .eq('id', ctx.partyId)
    .maybeSingle()
  if (lookupError) return failed('removeCover', lookupError, COVER_REMOVE_FAILED)
  const url = (current as { cover_image_url?: string | null } | null)?.cover_image_url ?? null
  if (url === null) return { ok: true }
  const path = bucketPathFromUrl(url, COVER_BUCKET)
  if (path) {
    // The original and every variant it may have, in one call.
    const { error: removeError } = await sb.storage.from(COVER_BUCKET).remove(imageObjectPaths(path, 'cover'))
    if (removeError) return failed('removeCover', removeError, COVER_REMOVE_FAILED)
  }
  // Cleared only if the row still names the cover just removed: a new cover set
  // meanwhile is its own (live) set, and nulling the row would strand it in public.
  const { data: cleared, error } = await sb
    .from('parties')
    .update({ cover_image_url: null })
    .eq('id', ctx.partyId)
    .eq('cover_image_url', url)
    .select('id')
  if (error) return failed('removeCover', error, COVER_REMOVE_FAILED)
  if (cleared?.length) return { ok: true }
  // Nothing matched: another write got there first. Already gone (a racing remove,
  // or the party deleted) is what the host asked for; a new cover is not.
  const { data: now, error: nowError } = await sb
    .from('parties')
    .select('cover_image_url')
    .eq('id', ctx.partyId)
    .maybeSingle()
  if (nowError) return failed('removeCover', nowError, COVER_REMOVE_FAILED)
  return now?.cover_image_url ? { ok: false, error: COVER_CHANGED } : { ok: true }
}

// ---- the party ----

// Permanent party deletion — the host's own erasure path (and how we service a
// GDPR request without a support ticket).
//
// items / claims / rsvps / songs / photos all cascade off parties.id, so the single
// row delete takes the whole tree. Storage objects do NOT cascade, so
// deletePartyWithFiles purges the party's files first (orphans included) and stops
// with the party intact if that fails: this is an erasure request, and we can't call
// it erased while the files are still served.
//
// `events` rows are deliberately KEPT. The table is append-only with no FKs exactly
// so deleting a party never erases its funnel history, and attribution edges use ON
// DELETE SET NULL rather than cascade. Events carry an opaque random guest_token and
// no name, email or free text — retaining them retains no personal data, while
// deleting them would silently corrupt the north-star metric.
//
// The adapter refreshes only the guest page afterwards (see hostDeleteParty).
export async function deleteParty(ctx: HostCtx): Promise<ActionResult> {
  const del = await deletePartyWithFiles(supabaseServer(), ctx.partyId)
  if (!del.ok) {
    return del.stage === 'files'
      ? failed('deleteParty', del.error, "Couldn't delete your party's photos, so your party wasn't deleted. Try again.")
      : failed('deleteParty', del.error, "Couldn't delete your party. Try again.")
  }
  return { ok: true }
}
