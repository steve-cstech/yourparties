import 'server-only'
import { createHash } from 'node:crypto'
import { supabaseServer } from './supabase-server'
import { newAuthToken } from './tokens'
import type { AccountState } from './types'

// Optional host accounts: emailed single-use sign-in links + an httpOnly session
// cookie. This module is pure data logic (no cookies — the cookie name and its
// helpers live in src/lib/host-session.ts) so it can be tested against the real
// database; src/actions/account.ts handles the request side.

export const LOGIN_TTL_MS = 20 * 60 * 1000
// Shared by the DB row's expires_at (here) and the cookie's maxAge (host-session):
// the two must never drift, or a cookie would outlive/trail its session row.
export const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000

export interface SignedInHost {
  id: string
  email: string
}

// A host resolved from a live session. authenticatedAt is when that session was
// created, i.e. when they last proved they own the address: the recent-sign-in
// rule for deleting an account (src/lib/host-account.ts) reads it.
export interface SessionHost extends SignedInHost {
  authenticatedAt: string
  // The host_sessions row, which a push device registered through it is tied to (0033).
  sessionId: string
}

export interface OwnedParty {
  title: string
  guest_slug: string
  starts_at: string | null
  // The party's zone (null = UK), joined in by listOwnedParties; not an RPC column.
  time_zone?: string | null
  // Aggregates from the owned_parties_summary RPC (0021): the My parties meta line.
  going_count: number
  open_items: number
  photo_count: number
}

// The RPC's `returns table` columns, in order — asserted against the migration
// file by test/unit/owned-parties.test.ts.
export const OWNED_PARTY_COLUMNS = [
  'title',
  'guest_slug',
  'starts_at',
  'going_count',
  'open_items',
  'photo_count',
] as const

// The raw tokens are 256-bit random values, so a plain SHA-256 is sufficient (no
// salt/stretching needed), and lookups by hash leak nothing useful via timing.
export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}

// The app's device binding (PKCE-style): the app keeps a random verifier and sends
// only this challenge. A code or emailed token minted for the challenge is redeemed
// only together with the verifier, which never leaves the device.
export function challengeFor(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase()
}

// Mint a sign-in link token. partyId must only be passed by a caller that has
// already verified the host capability for that party. The email is normalised
// here even though requestSignIn already did — callers other than the action
// (and the DB CHECK email = lower(email)) must not depend on that. appChallenge
// binds the token to the app device that asked for it (see consumeLoginToken).
export async function createLoginToken(
  email: string,
  partyId: string | null,
  appChallenge: string | null = null,
): Promise<string> {
  const raw = newAuthToken()
  const { error } = await supabaseServer()
    .from('host_login_tokens')
    .insert({
      token_hash: hashToken(raw),
      email: normaliseEmail(email),
      party_id: partyId,
      app_challenge: appChallenge,
      expires_at: new Date(Date.now() + LOGIN_TTL_MS).toISOString(),
    })
  if (error) throw new Error('createLoginToken: ' + error.message)
  return raw
}

// The web confirm page's length cap, applied before hashing so a hostile POST
// can't force a hash over an arbitrarily large string.
export const LOGIN_TOKEN_MAX_LENGTH = 100

// Who a live web sign-in link signs in, so the confirm page can say so before the
// button is pressed (a forwarded link must not quietly sign someone into a
// stranger's account). Read-only: the token is consumed only by consumeLoginToken,
// so a link scanner's prefetch still burns nothing. App-bound links are never shown
// here — they can only be redeemed by the device that asked for them.
export async function peekLoginToken(raw: string): Promise<string | null> {
  if (!raw || raw.length > LOGIN_TOKEN_MAX_LENGTH) return null
  const { data, error } = await supabaseServer()
    .from('host_login_tokens')
    .select('email')
    .eq('token_hash', hashToken(raw))
    .is('used_at', null)
    .gt('expires_at', new Date().toISOString())
    .is('app_challenge', null)
    .maybeSingle()
  if (error) throw new Error('peekLoginToken: ' + error.message)
  return (data?.email as string | undefined) ?? null
}

// Atomically mark the token used (only if unused and unexpired), so two
// concurrent confirmations can't both succeed. Returns the account it signs into
// and, when the link named a party, whether that party is now this account's
// (`attached`: null when no party was named, false when another account owns it).
// The app binding is checked both ways inside that same statement: the web
// (no appVerifier) matches only tokens with no app_challenge, and the app matches
// only the token minted for its verifier's challenge, so neither door can redeem
// the other's link and a mismatch doesn't burn the token.
export async function consumeLoginToken(
  raw: string,
  opts: { appVerifier?: string } = {},
): Promise<{ host: SignedInHost; attached: boolean | null } | null> {
  if (!raw) return null
  const sb = supabaseServer()
  const now = new Date().toISOString()
  const query = sb
    .from('host_login_tokens')
    .update({ used_at: now })
    .eq('token_hash', hashToken(raw))
    .is('used_at', null)
    .gt('expires_at', now)
  const bound =
    opts.appVerifier !== undefined
      ? query.eq('app_challenge', challengeFor(opts.appVerifier))
      : query.is('app_challenge', null)
  const { data: tok } = await bound.select('email, party_id').maybeSingle()
  if (!tok) return null

  const { data: host, error } = await sb
    .from('hosts')
    .upsert({ email: tok.email as string, last_login_at: now }, { onConflict: 'email' })
    .select('id, email')
    .single()
  if (error || !host) throw new Error('consumeLoginToken: ' + (error?.message ?? 'no host'))

  const signedIn = { id: host.id as string, email: host.email as string }
  const partyId = (tok.party_id as string | null) ?? null
  const attached = partyId ? await attachPartyToHost(partyId, signedIn.id) : null
  return { host: signedIn, attached }
}

// Claim an unowned party for this account, in a single guarded statement: the
// update matches only while owner_id is null or already this host, which is
// exactly the "never take a party from another account" invariant (and a failed
// update surfaces as an error instead of masquerading as "already owned").
// Returns true when the party is now this host's — including a two-tab race,
// where the second confirmation finds it already saved to the same account — and
// false only when another account owns it (or the party no longer exists). hostId
// is a server-side uuid, never client input, so it is safe inside the filter.
export async function attachPartyToHost(partyId: string, hostId: string): Promise<boolean> {
  const { data, error } = await supabaseServer()
    .from('parties')
    .update({ owner_id: hostId })
    .eq('id', partyId)
    .or(`owner_id.is.null,owner_id.eq.${hostId}`)
    .select('owner_id')
    .maybeSingle()
  if (error) throw new Error('attachPartyToHost: ' + error.message)
  return data?.owner_id === hostId
}

export async function createSession(hostId: string): Promise<string> {
  const raw = newAuthToken()
  const { error } = await supabaseServer()
    .from('host_sessions')
    .insert({
      token_hash: hashToken(raw),
      host_id: hostId,
      expires_at: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    })
  if (error) throw new Error('createSession: ' + error.message)
  return raw
}

// Null means "no such session": a lookup that fails throws instead, because an
// outage read as "signed out" would make the app wipe its saved session (it keeps
// it on anything but a 401) and the web render a signed-in page as a stranger's.
// Callers that render decide what to do with the throw (getSignedInHost: null +
// report); the app API lets it become a generic 500.
export async function resolveSession(raw: string | null | undefined): Promise<SessionHost | null> {
  if (!raw) return null
  const { data, error } = await supabaseServer()
    .from('host_sessions')
    .select('id, created_at, expires_at, hosts(id, email)')
    .eq('token_hash', hashToken(raw))
    .maybeSingle()
  if (error) throw new Error('resolveSession: ' + error.message)
  if (!data || new Date(data.expires_at as string).getTime() <= Date.now()) return null
  const host = data.hosts as unknown as SignedInHost | null
  return host ? { id: host.id, email: host.email, authenticatedAt: data.created_at as string, sessionId: data.id as string } : null
}

// Throws when the delete fails: a sign-out that didn't end the session must not be
// reported as done, or a copied session would stay valid for up to 90 days.
export async function deleteSession(raw: string): Promise<void> {
  const { error } = await supabaseServer().from('host_sessions').delete().eq('token_hash', hashToken(raw))
  if (error) throw new Error('deleteSession: ' + error.message)
}

export function accountStateFor(ownerId: string | null, host: SignedInHost | null): AccountState {
  if (ownerId) {
    if (host?.id === ownerId) return { kind: 'owned', email: host.email }
    return host ? { kind: 'owned-by-other' } : { kind: 'saved-signed-out' }
  }
  return host ? { kind: 'signed-in', email: host.email } : { kind: 'anon' }
}

// The signed-in host's party list for My parties. host_token is deliberately NOT
// selected: the dashboard link is session-based (/p/[slug]/host), so the host
// link never crosses into any rendered page. Secondary sort by created_at keeps
// undated parties in a stable order (starts_at alone is ambiguous when null).
export async function listOwnedParties(hostId: string): Promise<OwnedParty[]> {
  const { data, error } = await supabaseServer().rpc('owned_parties_summary', { p_owner_id: hostId })
  if (error) throw new Error('listOwnedParties: ' + error.message)
  const rows = (data ?? []) as OwnedParty[]
  // The RPC's column list is pinned to 0021, so each party's zone comes from a second
  // read of the same owner's rows (id from the session, never the client).
  const zones = await supabaseServer().from('parties').select('guest_slug, time_zone').eq('owner_id', hostId)
  if (zones.error) throw new Error('listOwnedParties zones: ' + zones.error.message)
  const zoneBySlug = new Map((zones.data ?? []).map((z) => [z.guest_slug as string, (z.time_zone as string | null) ?? null]))
  return rows.map((r) => ({ ...r, time_zone: zoneBySlug.get(r.guest_slug) ?? null }))
}
