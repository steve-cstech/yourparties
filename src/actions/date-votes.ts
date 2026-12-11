'use server'

import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { z } from 'zod'
import { supabaseServer } from '@/lib/supabase-server'
import { setGuestName } from '@/lib/identity'
import { dateVotesInput, formObject, guestNameInput } from '@/lib/validation'
import { resolveGuest, resolveGuestWrite } from '@/lib/guest-write'
import { logEvent } from '@/lib/events'
import { countsAsGuestFunnel } from '@/lib/funnel'
import { clientIp, perIpLimit, rateLimit } from '@/lib/rate-limit'
import { failedWrite } from '@/lib/action-errors'
import { notifyHost } from '@/lib/push'
import { dateVoteState } from '@/lib/date-vote'
import { MAX_DATE_OPTIONS, MAX_DATE_VOTERS_PER_PARTY, MAX_NEW_DATE_VOTERS_PER_IP_PER_PARTY } from '@/lib/limits'
import type { ActionResult } from '@/lib/types'

const FAILED = "Couldn't save your vote just now. Please try again."
const OPTION_ID = z.string().uuid()

/**
 * "Find the date": the guest's whole set of ticks, replacing what they had. One
 * comma-joined `option_ids` field (a form keeps only the last of a repeated key);
 * empty withdraws every vote. Ticking needs a name and goes through
 * resolveGuestWrite (a removed guest is refused); withdrawing goes through
 * resolveGuest, so a removed guest can still take their votes back. Only options on
 * the slug-derived party count, and new ticks only while voting is open; withdrawing
 * works in every state, because the voters' names stay on the page after a pick.
 */
export async function setDateVotes(formData: FormData): Promise<ActionResult> {
  const parsed = dateVotesInput.safeParse(formObject(formData))
  if (!parsed.success) return { ok: false, error: 'Invalid input' }
  const limited = await perIpLimit('date-vote', 120, 60 * 1000)
  if (limited) return limited
  const { slug } = parsed.data

  const ids = (parsed.data.option_ids ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  if (ids.length > MAX_DATE_OPTIONS || new Set(ids).size !== ids.length || ids.some((id) => !OPTION_ID.safeParse(id).success)) {
    return { ok: false, error: 'Invalid input' }
  }
  const voting = ids.length > 0
  let guestName = ''
  if (voting) {
    const name = guestNameInput.safeParse(parsed.data.guest_name ?? '')
    if (!name.success) return { ok: false, error: name.error.issues[0]?.message ?? 'Invalid input' }
    guestName = name.data
  }

  const guest = voting ? await resolveGuestWrite(slug) : await resolveGuest(slug)
  if (!guest.ok) return guest
  const { partyId, token } = guest

  const sb = supabaseServer()
  const [partyRes, optionsRes, mineRes] = await Promise.all([
    sb.from('parties').select('starts_at').eq('id', partyId).single(),
    sb.from('date_options').select('id, starts_at').eq('party_id', partyId),
    sb.from('date_votes').select('option_id').eq('party_id', partyId).eq('guest_token', token),
  ])
  const readError = partyRes.error ?? optionsRes.error ?? mineRes.error
  if (readError) return failedWrite('guest', 'date-votes', readError, FAILED)
  const options = (optionsRes.data ?? []) as { id: string; starts_at: string }[]
  const startsAt = (partyRes.data as { starts_at: string | null }).starts_at
  if (voting && (!options.length || dateVoteState(startsAt, options) !== 'open')) {
    return { ok: false, error: 'Voting on the date has closed.' }
  }
  const had = new Set(((mineRes.data ?? []) as { option_id: string }[]).map((v) => v.option_id))
  const now = Date.now()
  for (const id of ids) {
    const option = options.find((o) => o.id === id)
    if (!option) return { ok: false, error: 'That date isn’t on this party.' }
    // An old tick on a date that has since passed may stay; a new one may not.
    if (!had.has(id) && new Date(option.starts_at).getTime() <= now) {
      return { ok: false, error: 'That date has already passed.' }
    }
  }

  // A guest with no ticks now joins the voter count. Whether they are a NEW voter (the
  // address budget, the host's push) is decided by an earlier date_voted event, not by
  // their current ticks: withdrawing, or the host removing the one date they ticked,
  // empties those, and voting again must not push the host or spend the budget again.
  // (The event is logged only for real guest activity, the same rule as the push, so
  // only the host's or a demo party's re-votes can count twice; they never push.)
  const joining = voting && had.size === 0
  let newVoter = false
  if (joining) {
    // Each fresh cookie is a fresh guest, so without these a script could flood the
    // totals. Count then write, like RSVPs: votes landing together can take a full
    // party a few past the cap (accepted; six options × 150 stays far under the 1,000-row
    // read). The party cap goes first so a refusal doesn't spend the address's budget.
    const [votersRes, priorRes] = await Promise.all([
      sb.from('date_votes').select('guest_token').eq('party_id', partyId),
      sb.from('events').select('id').eq('party_id', partyId).eq('guest_token', token).eq('name', 'date_voted').limit(1),
    ])
    const countError = votersRes.error ?? priorRes.error
    if (countError) return failedWrite('guest', 'date-votes', countError, FAILED)
    if (new Set((votersRes.data ?? []).map((v) => v.guest_token as string)).size >= MAX_DATE_VOTERS_PER_PARTY) {
      return { ok: false, error: 'This party has reached its limit of votes.' }
    }
    newVoter = !(priorRes.data ?? []).length
    if (newVoter) {
      const ip = await clientIp()
      if (!(await rateLimit(`date-voter:${partyId}:${ip}`, MAX_NEW_DATE_VOTERS_PER_IP_PER_PARTY, 24 * 60 * 60 * 1000))) {
        return { ok: false, error: 'Too many new votes from here for this party today.' }
      }
    }
  }

  if (voting) {
    await setGuestName(guestName)
    // Ticked ones first (a re-tick refreshes the name), then the rest go: a failure
    // between the two leaves extra ticks, never a guest with none.
    const { error } = await sb.from('date_votes').upsert(
      ids.map((option_id) => ({ option_id, party_id: partyId, guest_token: token, guest_name: guestName })),
      { onConflict: 'option_id,guest_token' },
    )
    if (error) return failedWrite('guest', 'date-votes', error, FAILED)
  }
  let drop = sb.from('date_votes').delete().eq('party_id', partyId).eq('guest_token', token)
  if (voting) drop = drop.not('option_id', 'in', `(${ids.join(',')})`)
  const { error: dropError } = await drop
  if (dropError) return failedWrite('guest', 'date-votes', dropError, FAILED)

  if (voting && (await countsAsGuestFunnel(slug, partyId))) {
    // Tell the owner's phone on a guest's FIRST vote only (changing ticks isn't news),
    // after the response, and only for real guest activity (not the host, not demo).
    if (newVoter) after(() => notifyHost(partyId, 'date_vote', guestName))
    await logEvent({ name: 'date_voted', party_id: partyId, guest_token: token, props: { options: ids.length } })
  }
  revalidatePath(`/p/${slug}`)
  return { ok: true }
}
