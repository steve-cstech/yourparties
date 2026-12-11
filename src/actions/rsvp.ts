'use server'

import { revalidatePath } from 'next/cache'
import { supabaseServer } from '@/lib/supabase-server'
import { setGuestName } from '@/lib/identity'
import { rsvpInput, formObject, MAX_RSVPS_PER_PARTY, MAX_NEW_RSVPS_PER_IP_PER_PARTY } from '@/lib/validation'
import { resolveGuestWrite } from '@/lib/guest-write'
import { logEvent } from '@/lib/events'
import { countsAsGuestFunnel } from '@/lib/funnel'
import { clientIp, perIpLimit, rateLimit } from '@/lib/rate-limit'
import { failedWrite } from '@/lib/action-errors'
import { after } from 'next/server'
import { notifyHost } from '@/lib/push'
import { normaliseGuestEmail } from '@/lib/guest-mail'
import {
  shouldSendConfirmation,
  freshConfirmation,
  partyConfirmBudgetOk,
  sendConfirmation,
} from '@/lib/email-consent'
import type { ActionResult } from '@/lib/types'

export async function submitRsvp(formData: FormData): Promise<ActionResult> {
  const parsed = rsvpInput.safeParse(formObject(formData))
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  }
  const limited = await perIpLimit('rsvp', 120, 60 * 1000)
  if (limited) return limited
  const { slug, status, party_size, guest_name, dietary } = parsed.data
  const reminder_email = parsed.data.reminder_email ? normaliseGuestEmail(parsed.data.reminder_email) : undefined

  const guestWrite = await resolveGuestWrite(slug)
  if (!guestWrite.ok) return guestWrite
  const { partyId, token } = guestWrite

  await setGuestName(guest_name)

  const sb = supabaseServer()
  // Only include reminder_email in the payload when the guest provided one. On an
  // upsert that means a later RSVP with a blank field keeps a previously-saved
  // address rather than nulling it (an omitted column isn't in the UPDATE set).
  const row: Record<string, unknown> = {
    party_id: partyId,
    guest_token: token,
    guest_name,
    status,
    party_size,
    updated_at: new Date().toISOString(),
  }
  // Food needs (host-only, 0039): written only when the form sent the field ('none'
  // arrives as []), so a reply without it keeps what's stored. A "can't go" clears
  // them — they're for a guest who is coming.
  if (status === 'no') row.dietary = []
  else if (dietary !== undefined) row.dietary = dietary

  // Confirmation (0016): a new or changed address is unconfirmed and gets ONE email —
  // the confirmation — until its owner clicks it. Compared against this guest's own
  // row (party_id + guest_token). Two saves racing on that read could otherwise
  // leave one save's address beside the other's link; the rsvps trigger in 0035
  // clears the confirmation whenever the address changes without a fresh token.
  let confirmToken: string | null = null
  // The guest's previous RSVP, if any: its status decides whether this save is news
  // for the host's phone, its address whether a confirmation goes out.
  const { data: prev, error: prevError } = await sb
    .from('rsvps')
    .select('status, reminder_email, reminder_email_confirmed_at, reminder_email_confirm_sent_at')
    .eq('party_id', partyId)
    .eq('guest_token', token)
    .maybeSingle()
  // A failed read must not pass for "no reply yet": that would charge a returning
  // guest against the new-reply caps below.
  if (prevError) return failedWrite('guest', 'rsvp', prevError, "Couldn't save your RSVP just now. Please try again.")
  if (!prev) {
    // A new reply. Each fresh cookie is a fresh guest, so without these a script could
    // flood the headcount and push real replies out of the page's read.
    // The party cap is a count, then the upsert: replies landing at the same moment can
    // take a full party a few past MAX_RSVPS_PER_PARTY. Accepted — the cap sits at half
    // the 1,000-row read, so a burst can't reach it, and the per-address limit bounds it.
    // It is checked first so a refused reply doesn't spend the address's budget.
    const { count, error: countError } = await sb
      .from('rsvps')
      .select('id', { count: 'exact', head: true })
      .eq('party_id', partyId)
    if (countError) return failedWrite('guest', 'rsvp', countError, "Couldn't save your RSVP just now. Please try again.")
    if ((count ?? 0) >= MAX_RSVPS_PER_PARTY) {
      return { ok: false, error: 'This party has reached its limit of replies.' }
    }
    const ip = await clientIp()
    if (!(await rateLimit(`rsvp-new:${partyId}:${ip}`, MAX_NEW_RSVPS_PER_IP_PER_PARTY, 24 * 60 * 60 * 1000))) {
      return { ok: false, error: 'Too many replies from here for this party today.' }
    }
  }
  if (reminder_email) {
    row.reminder_email = reminder_email
    const prevState = prev
      ? {
          email: prev.reminder_email as string | null,
          confirmedAt: prev.reminder_email_confirmed_at as string | null,
          sentAt: prev.reminder_email_confirm_sent_at as string | null,
        }
      : null
    // A new or changed address can trigger an email to it, so it costs more:
    // per-IP, and fail-closed in production. Re-saving the same address isn't charged.
    if (
      prevState?.email !== reminder_email &&
      !(await rateLimit(`rsvp-email:${await clientIp()}`, 10, 60 * 60 * 1000, { failClosed: true }))
    ) {
      return { ok: false, error: 'Too many reminder sign-ups from here. Try again later, or RSVP without an email.' }
    }
    const now = new Date()
    if (shouldSendConfirmation(prevState, reminder_email, now)) {
      if (await partyConfirmBudgetOk(partyId)) {
        const fresh = freshConfirmation('rsvp', now)
        confirmToken = fresh.token
        Object.assign(row, fresh.columns)
      } else if (prevState?.email !== reminder_email) {
        // Changed, but no confirmation budget today: keep it unconfirmed with no
        // link sent, so the guest's next save retries.
        Object.assign(row, {
          reminder_email_confirmed_at: null,
          reminder_email_token_hash: null,
          reminder_email_confirm_sent_at: null,
        })
      }
    }
  }
  const { data: saved, error } = await sb
    .from('rsvps')
    .upsert(row, { onConflict: 'party_id,guest_token' })
    .select('id')
    .single()
  if (error) return failedWrite('guest', 'rsvp', error, "Couldn't save your RSVP just now. Please try again.")

  // Sent only after the row holds the token's hash, so the link works on arrival.
  if (confirmToken && reminder_email && saved) {
    await sendConfirmation('rsvp', { id: saved.id as string, partyId, email: reminder_email, token: confirmToken })
  }

  const counts = await countsAsGuestFunnel(slug, partyId)
  if (counts && prev?.status !== status) {
    // Tell the owner's phone (push.ts) — after the response, and only for real guest
    // activity: `counts` is the same exclusion as the funnel event (not the host, not demo).
    after(() => notifyHost(partyId, `rsvp_${status}`, guest_name))
  }
  if (counts) {
    await logEvent({
      name: 'guest_rsvped',
      party_id: partyId,
      guest_token: token,
      props: { status, party_size },
    })
  }
  revalidatePath(`/p/${slug}`)
  return { ok: true }
}
