import 'server-only'
import { cookies } from 'next/headers'
import { supabaseServer } from '@/lib/supabase-server'
import { lookupPartyIdBySlug } from '@/lib/parties'
import { getGuestToken, guestCookieName, SECURE } from '@/lib/identity'
import { newGuestToken } from '@/lib/tokens'
import { failedWrite } from '@/lib/action-errors'

const REMOVED_MESSAGE = 'The host has removed you from this party.'
// A failed lookup is not a missing party: the guest should try again, not give up.
const READ_FAILED_MESSAGE = "Couldn't reach the party just now. Please try again."


type Refusal = { ok: false; error: string }
export type GuestWrite = { ok: true; partyId: string; token: string } | Refusal

// The per-party guest token, minted here if the visitor somehow arrives without one
// (a POST straight to the action, or a cleared cookie). Middleware normally sets it
// on the first GET of /p/[slug]; an action may set cookies where render cannot.
async function guestTokenFor(slug: string): Promise<string> {
  const existing = await getGuestToken(slug)
  if (existing) return existing
  const token = newGuestToken()
  const c = await cookies()
  c.set(guestCookieName(slug), token, {
    httpOnly: true,
    secure: SECURE,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  })
  return token
}

/**
 * The guest behind a request: the party derived from the slug (never a client id)
 * and the guest's token for it. This alone is enough to REMOVE the guest's own rows,
 * which a removed guest may still do (the privacy page promises guests can take down
 * what they posted). Anything that adds or changes content goes through
 * resolveGuestWrite instead.
 */
export async function resolveGuest(slug: string, opts: { mintToken?: boolean } = {}): Promise<GuestWrite> {
  let partyId: string | null
  try {
    partyId = await lookupPartyIdBySlug(slug) // capability resolution
  } catch {
    return { ok: false, error: READ_FAILED_MESSAGE } // reported by the lookup
  }
  if (!partyId) return { ok: false, error: 'Party not found' }
  // Minted only once the slug names a party, so a made-up slug never gets a cookie.
  const token = opts.mintToken ? await guestTokenFor(slug) : await getGuestToken(slug)
  if (!token) return { ok: false, error: 'We lost your session. Refresh the page and try again.' }
  return { ok: true, partyId, token }
}

/**
 * Whether the host has removed this token from this party: the refusal to return,
 * or null when the guest may write. A failed lookup fails closed.
 */
export async function guestBlocked(partyId: string, token: string): Promise<Refusal | null> {
  const { data, error } = await supabaseServer()
    .from('party_guest_blocks')
    .select('guest_token')
    .eq('party_id', partyId)
    .eq('guest_token', token)
    .maybeSingle()
  if (error) return failedWrite('guest', 'blocks', error, "Couldn't save that just now. Please try again.")
  return data ? { ok: false, error: REMOVED_MESSAGE } : null
}

/**
 * The one check every guest content write (claim, resize, RSVP, song, photo)
 * passes through: resolveGuest, then refuse a guest the host has removed.
 */
export async function resolveGuestWrite(slug: string, opts: { mintToken?: boolean } = {}): Promise<GuestWrite> {
  const guest = await resolveGuest(slug, opts)
  if (!guest.ok) return guest
  return (await guestBlocked(guest.partyId, guest.token)) ?? guest
}
