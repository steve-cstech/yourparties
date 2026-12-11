import 'server-only'
import { supabaseServer } from './supabase-server'
import { deletePartyWithFiles } from './storage'
import { revokeAppleToken, type FetchLike } from './social-auth'
import { reportError } from './monitoring'
import type { SessionHost } from './host-auth'

// Deleting a host account: the account, every party it owns, and its sign-in
// identities. Required by App Store 5.1.1(v) and Google Play's account-deletion
// policy, and reached from /account/delete. Pure data logic (no cookies), like
// host-auth.ts, so it runs against the real database in the integration tests.
//
// Ownership alone never cascades (parties.owner_id is ON DELETE SET NULL, 0011):
// deleting the hosts row by itself would leave the parties working through their
// host links. An explicit erasure request deletes them, so this purges each one
// (storage first) before the account row goes.

/** The session must be this fresh, so a stolen 90-day session can't erase everything. */
export const RECENT_SIGN_IN_MS = 10 * 60 * 1000

/** List-purge-delete passes before giving up on parties that keep appearing. */
export const PURGE_PASSES = 3

/** Parties purged at once, so a big account fits inside the function's time limit. */
export const PURGE_CONCURRENCY = 4

export function signedInRecently(host: SessionHost, now = Date.now()): boolean {
  const at = new Date(host.authenticatedAt).getTime()
  return Number.isFinite(at) && now - at < RECENT_SIGN_IN_MS
}

export type DeleteAccountResult =
  | {
      ok: true
      partiesDeleted: number
      // An Apple identity we couldn't revoke (no stored token: signed in before
      // 0028, or the revoke call failed). TN3194's manual path: the user removes
      // the app under Apple ID settings, so the confirmation must tell them.
      appleManual: boolean
    }
  | { ok: false; reason: 'reauth' | 'failed' }

export interface DeleteAccountDeps {
  fetch?: FetchLike
  // Test seams: the real purge is the default, and a test wraps it to act
  // between the listing and the purge, or to make it fail. beforeAccountRow runs
  // just before each delete_host_if_unowned call, after that pass's purge.
  deleteParty?: typeof deletePartyWithFiles
  beforeAccountRow?: () => Promise<void>
}

const fail = (message: string, err?: unknown): DeleteAccountResult => {
  reportError('account', `deleteAccount: ${message}`, { err })
  return { ok: false, reason: 'failed' }
}

type AppleIdentity = { revoke_token: string | null; revoke_client_id: string | null }

// Revoke each stored Apple refresh token with the client id it was issued to.
// Returns true when any identity is left for the user to remove by hand (no
// stored token, or Apple refused); a failure is logged, never fatal.
async function revokeApple(identities: AppleIdentity[], fetchImpl?: FetchLike): Promise<boolean> {
  let manual = false
  for (const { revoke_token: token, revoke_client_id: clientId } of identities) {
    if (!token || !clientId) {
      manual = true
      continue
    }
    try {
      await revokeAppleToken(token, clientId, fetchImpl)
    } catch (err) {
      reportError('account', 'deleteAccount: Apple token revoke failed', { err })
      manual = true
    }
  }
  return manual
}

/**
 * Delete the account behind a live session, in this order:
 *  (a) its sessions, unused sign-in links (by email: host_login_tokens has no
 *      host FK) and the app's pending sign-in codes (app_handoffs), so no new
 *      owned party can be made through them mid-deletion. This
 *      also signs the user out everywhere: a failed deletion means signing in
 *      again, which satisfies the recent-sign-in rule for the retry;
 *  (b) its Apple identities' revoke tokens, read now because the identities
 *      cascade with the hosts row;
 *  (c) up to PURGE_PASSES passes of: list the owned parties, purge them storage
 *      first (deletePartyWithFiles), PURGE_CONCURRENCY at a time, then delete the
 *      hosts row through delete_host_if_unowned (0028), which locks it and refuses
 *      while any party still names it as owner, so a party created after the
 *      listing sends us round again. Any failure stops with the account row
 *      intact. Identities cascade with the row. email_suppressions is kept on
 *      purpose: it's the do-not-email list;
 *  (d) once the row is gone, the Apple refresh tokens, revoked with the client id
 *      each was issued to. A failed deletion never revokes anything; a failed
 *      revoke is logged and reported as appleManual.
 */
export async function deleteAccount(host: SessionHost, deps: DeleteAccountDeps = {}): Promise<DeleteAccountResult> {
  if (!signedInRecently(host)) return { ok: false, reason: 'reauth' }
  const sb = supabaseServer()
  const deleteParty = deps.deleteParty ?? deletePartyWithFiles

  // (a)
  const { error: sessionsError } = await sb.from('host_sessions').delete().eq('host_id', host.id)
  if (sessionsError) return fail('sessions', sessionsError)
  const { error: linksError } = await sb.from('host_login_tokens').delete().eq('email', host.email)
  if (linksError) return fail('sign-in links', linksError)
  const { error: handoffsError } = await sb.from('app_handoffs').delete().eq('host_id', host.id)
  if (handoffsError) return fail('app sign-in codes', handoffsError)

  // (b)
  const { data: apple, error: appleError } = await sb
    .from('host_identities')
    .select('revoke_token, revoke_client_id')
    .eq('host_id', host.id)
    .eq('provider', 'apple')
  if (appleError) return fail('reading Apple identities', appleError)

  // (c) Listed again on each pass: a request that resolved its session just
  // before (a) can still create an owned party.
  let partiesDeleted = 0
  for (let pass = 0; pass < PURGE_PASSES; pass++) {
    const { data, error } = await sb.from('parties').select('id').eq('owner_id', host.id)
    if (error) return fail('listing parties', error)
    const ids = (data ?? []).map((row) => row.id as string)
    for (let i = 0; i < ids.length; i += PURGE_CONCURRENCY) {
      const chunk = ids.slice(i, i + PURGE_CONCURRENCY)
      // allSettled, so a purge that throws still waits for the rest of its chunk
      // and ends in fail() (logged, session cookie cleared) rather than a throw.
      const results = await Promise.allSettled(chunk.map((id) => deleteParty(sb, id)))
      for (const [j, settled] of results.entries()) {
        if (settled.status === 'rejected') return fail(`purging party ${chunk[j]}`, settled.reason)
        const res = settled.value
        if (!res.ok) return fail(`purging party ${chunk[j]} (${res.stage})`, res.error)
        partiesDeleted++
      }
    }

    await deps.beforeAccountRow?.()
    const { data: outcome, error: rowError } = await sb.rpc('delete_host_if_unowned', { p_host_id: host.id })
    if (rowError) return fail('account row', rowError)
    if (outcome === 'still_owned') continue

    // (d)
    const appleManual = await revokeApple((apple ?? []) as AppleIdentity[], deps.fetch)
    return { ok: true, partiesDeleted, appleManual }
  }
  return fail(`parties still owned after ${PURGE_PASSES} passes`)
}
