import { describe, it, expect, beforeAll } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { decodeJwt } from 'jose'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  consumeLoginToken,
  createLoginToken,
  createSession,
  hashToken,
  resolveSession,
  type SessionHost,
} from '@/lib/host-auth'
import {
  deleteAccount,
  PURGE_CONCURRENCY,
  PURGE_PASSES,
  RECENT_SIGN_IN_MS,
  signedInRecently,
} from '@/lib/host-account'
import { signInWithIdentity, storeAppleRevokeToken } from '@/lib/social-auth'
import { COVER_BUCKET, PHOTO_BUCKET, deletePartyWithFiles } from '@/lib/storage'

// Runs against the real local Supabase; self-skips without the secret key. The
// only injections are deleteAccount's own seams: the Apple revoke call (FetchLike),
// a wrapper around the real party purge, to act between the listing and the purge
// or to make it fail, and a hook just before each account-row delete.
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

// The revoke call signs a client secret, so it needs a (throwaway) Apple config.
const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
process.env.SOCIAL_SIGNIN_DISABLED = ''
process.env.APPLE_TEAM_ID = 'TEAM123'
process.env.APPLE_KEY_ID = 'KEY123'
process.env.APPLE_CLIENT_ID = 'com.yourparties.web'
process.env.APPLE_REDIRECT_URI = 'https://www.yourparties.com/auth/oauth/apple/callback'
process.env.APPLE_PRIVATE_KEY = Buffer.from(
  ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
).toString('base64')

let sb: SupabaseClient

const email = () => `host.${rnd(8)}@example.com`

async function signedInHost(addr = email()): Promise<{ host: SessionHost; raw: string }> {
  const signedIn = await consumeLoginToken(await createLoginToken(addr, null))
  const raw = await createSession(signedIn!.host.id)
  return { host: (await resolveSession(raw))!, raw }
}

async function ownedParty(ownerId: string | null, title = 'Owned') {
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: 'acct' + rnd(10), host_token: 'h' + rnd(24), title, owner_id: ownerId })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return data.id as string
}

async function upload(bucket: string, partyId: string) {
  const { error } = await sb.storage
    .from(bucket)
    .upload(`${partyId}/${rnd(6)}.jpg`, new Uint8Array([0xff, 0xd8, 0xff]), { contentType: 'image/jpeg' })
  if (error) throw new Error(error.message)
}

async function files(bucket: string, partyId: string) {
  const { data } = await sb.storage.from(bucket).list(partyId)
  return (data ?? []).filter((o) => o.id !== null).length
}

const count = async (table: string, column: string, value: string) => {
  const { count: n } = await sb.from(table).select('*', { count: 'exact', head: true }).eq(column, value)
  return n ?? 0
}

const okFetch = (calls: URLSearchParams[], status = 200): typeof fetch =>
  (async (_url: RequestInfo | URL, init?: RequestInit) => {
    calls.push(new URLSearchParams(String(init?.body ?? '')))
    return new Response('', { status })
  }) as unknown as typeof fetch

dbDescribe('deleteAccount', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('deletes the account, its parties with their files, its sessions and its sign-in links', async () => {
    const { host, raw } = await signedInHost()
    const a = await ownedParty(host.id, 'A')
    const b = await ownedParty(host.id, 'B')
    await upload(COVER_BUCKET, a)
    await upload(PHOTO_BUCKET, b)
    await sb.from('rsvps').insert({ party_id: a, guest_token: 'g' + rnd(), guest_name: 'Sam', status: 'yes' })
    const unrelated = await ownedParty(null, 'Not mine')
    await createLoginToken(host.email, null) // an unused link

    const res = await deleteAccount(host)
    expect(res).toEqual({ ok: true, partiesDeleted: 2, appleManual: false })

    expect(await count('hosts', 'id', host.id)).toBe(0)
    expect(await count('parties', 'owner_id', host.id)).toBe(0)
    expect(await count('parties', 'id', a)).toBe(0)
    expect(await count('parties', 'id', b)).toBe(0)
    expect(await count('rsvps', 'party_id', a)).toBe(0)
    expect(await files(COVER_BUCKET, a)).toBe(0)
    expect(await files(PHOTO_BUCKET, b)).toBe(0)
    expect(await count('host_sessions', 'host_id', host.id)).toBe(0)
    expect(await resolveSession(raw)).toBeNull()
    expect(await count('host_login_tokens', 'email', host.email)).toBe(0)
    expect(await count('parties', 'id', unrelated)).toBe(1)
  })

  it('removes the sessions and sign-in links before it purges any party', async () => {
    const { host } = await signedInHost()
    await createSession(host.id) // a second device
    await createLoginToken(host.email, null) // a link still in the inbox
    await ownedParty(host.id)
    const seen: number[][] = []
    const res = await deleteAccount(host, {
      deleteParty: async (client, id) => {
        seen.push([
          await count('host_sessions', 'host_id', host.id),
          await count('host_login_tokens', 'email', host.email),
        ])
        return deletePartyWithFiles(client, id)
      },
    })
    expect(res.ok).toBe(true)
    expect(seen).toEqual([[0, 0]])
  })

  it('also deletes a party created for the owner after the first listing', async () => {
    const { host } = await signedInHost()
    await ownedParty(host.id, 'First')
    let late: string | null = null
    const res = await deleteAccount(host, {
      deleteParty: async (client, id) => {
        if (!late) late = await ownedParty(host.id, 'Created mid-deletion')
        return deletePartyWithFiles(client, id)
      },
    })
    expect(res).toEqual({ ok: true, partiesDeleted: 2, appleManual: false })
    expect(await count('parties', 'id', late!)).toBe(0)
  })

  it('catches a party created after the last listing, at the locked account-row delete', async () => {
    const { host } = await signedInHost()
    let late: string | null = null
    const res = await deleteAccount(host, {
      beforeAccountRow: async () => {
        if (!late) late = await ownedParty(host.id, 'Created after the last listing')
      },
    })
    expect(res).toEqual({ ok: true, partiesDeleted: 1, appleManual: false })
    expect(await count('parties', 'id', late!)).toBe(0)
    expect(await count('hosts', 'id', host.id)).toBe(0)
  })

  it('purges many parties, at most PURGE_CONCURRENCY at once', async () => {
    const { host } = await signedInHost()
    const ids = await Promise.all(Array.from({ length: 10 }, (_, i) => ownedParty(host.id, `Party ${i}`)))
    let inFlight = 0
    let maxInFlight = 0
    const res = await deleteAccount(host, {
      deleteParty: async (client, id) => {
        maxInFlight = Math.max(maxInFlight, ++inFlight)
        try {
          return await deletePartyWithFiles(client, id)
        } finally {
          inFlight--
        }
      },
    })
    expect(res).toEqual({ ok: true, partiesDeleted: 10, appleManual: false })
    expect(maxInFlight).toBe(PURGE_CONCURRENCY)
    for (const id of ids) expect(await count('parties', 'id', id)).toBe(0)
    expect(await count('hosts', 'id', host.id)).toBe(0)
  })

  it(`gives up with the account intact if parties keep appearing for ${PURGE_PASSES} rounds`, async () => {
    const { host } = await signedInHost()
    await ownedParty(host.id)
    const res = await deleteAccount(host, {
      deleteParty: async (client, id) => {
        await ownedParty(host.id, 'Another one')
        return deletePartyWithFiles(client, id)
      },
    })
    expect(res).toEqual({ ok: false, reason: 'failed' })
    expect(await count('hosts', 'id', host.id)).toBe(1)
    expect(await count('parties', 'owner_id', host.id)).toBe(1)
  })

  it('stops with the account row intact when a purge fails, and never revokes Apple', async () => {
    const appleSub = 'a-' + rnd(12)
    const host = await signInWithIdentity({
      provider: 'apple',
      providerAccountId: appleSub,
      email: email(),
      emailVerified: true,
      mayJoinExisting: true,
      mayCreate: true,
      name: null,
    })
    await storeAppleRevokeToken(appleSub, 'refresh-kept', 'com.yourparties.web')
    const session = (await resolveSession(await createSession(host.id)))!
    const p = await ownedParty(host.id)
    await upload(COVER_BUCKET, p)
    const calls: URLSearchParams[] = []
    const res = await deleteAccount(session, {
      fetch: okFetch(calls),
      deleteParty: async () => ({ ok: false, stage: 'files', error: 'storage is down' }),
    })
    expect(res).toEqual({ ok: false, reason: 'failed' })
    expect(calls).toHaveLength(0)
    expect(await count('host_identities', 'provider_account_id', appleSub)).toBe(1)
    expect(await count('hosts', 'id', host.id)).toBe(1)
    expect(await count('parties', 'id', p)).toBe(1)
    expect(await files(COVER_BUCKET, p)).toBe(1)
    // Step one already ran: the user has to sign in again to retry.
    expect(await count('host_sessions', 'host_id', host.id)).toBe(0)
  })

  it('returns failed, not a throw, when a purge rejects', async () => {
    const { host } = await signedInHost()
    const p = await ownedParty(host.id)
    const res = await deleteAccount(host, {
      deleteParty: async () => {
        throw new Error('network down')
      },
    })
    expect(res).toEqual({ ok: false, reason: 'failed' })
    expect(await count('hosts', 'id', host.id)).toBe(1)
    expect(await count('parties', 'id', p)).toBe(1)
  })

  it('refuses a session older than 10 minutes and changes nothing', async () => {
    const { host, raw } = await signedInHost()
    const p = await ownedParty(host.id)
    const old = new Date(Date.now() - RECENT_SIGN_IN_MS - 1000).toISOString()
    await sb.from('host_sessions').update({ created_at: old }).eq('token_hash', hashToken(raw))
    const stale = (await resolveSession(raw))!
    expect(new Date(stale.authenticatedAt).getTime()).toBe(new Date(old).getTime())
    expect(signedInRecently(stale)).toBe(false)

    expect(await deleteAccount(stale)).toEqual({ ok: false, reason: 'reauth' })
    expect(await count('hosts', 'id', host.id)).toBe(1)
    expect(await count('parties', 'id', p)).toBe(1)
    expect(await resolveSession(raw)).not.toBeNull()
  })

  it('revokes a stored Apple token with the client id it was issued to, then cascades the identity', async () => {
    const appleSub = 'a-' + rnd(12)
    const host = await signInWithIdentity({
      provider: 'apple',
      providerAccountId: appleSub,
      email: email(),
      emailVerified: true,
      mayJoinExisting: true,
      mayCreate: true,
      name: null,
    })
    await storeAppleRevokeToken(appleSub, 'refresh-' + appleSub, 'com.yourparties.app')
    const session = (await resolveSession(await createSession(host.id)))!

    const calls: URLSearchParams[] = []
    const res = await deleteAccount(session, { fetch: okFetch(calls) })
    expect(res).toEqual({ ok: true, partiesDeleted: 0, appleManual: false })
    expect(calls).toHaveLength(1)
    expect(calls[0].get('client_id')).toBe('com.yourparties.app')
    expect(calls[0].get('token')).toBe('refresh-' + appleSub)
    expect(decodeJwt(calls[0].get('client_secret')!).sub).toBe('com.yourparties.app')
    expect(await count('host_identities', 'provider_account_id', appleSub)).toBe(0)
  })

  it('revokes Apple only after the account row is gone', async () => {
    const appleSub = 'a-' + rnd(12)
    const host = await signInWithIdentity({
      provider: 'apple',
      providerAccountId: appleSub,
      email: email(),
      emailVerified: true,
      mayJoinExisting: true,
      mayCreate: true,
      name: null,
    })
    await storeAppleRevokeToken(appleSub, 'refresh-order', 'com.yourparties.web')
    await ownedParty(host.id)
    const session = (await resolveSession(await createSession(host.id)))!
    const hostRowsAtRevoke: number[] = []
    const res = await deleteAccount(session, {
      fetch: (async () => {
        hostRowsAtRevoke.push(await count('hosts', 'id', host.id))
        return new Response('', { status: 200 })
      }) as unknown as typeof fetch,
    })
    expect(res).toEqual({ ok: true, partiesDeleted: 1, appleManual: false })
    expect(hostRowsAtRevoke).toEqual([0])
  })

  it('carries on when Apple refuses the revoke, and flags the manual step', async () => {
    const appleSub = 'a-' + rnd(12)
    const host = await signInWithIdentity({
      provider: 'apple',
      providerAccountId: appleSub,
      email: email(),
      emailVerified: true,
      mayJoinExisting: true,
      mayCreate: true,
      name: null,
    })
    await storeAppleRevokeToken(appleSub, 'refresh-x', 'com.yourparties.web')
    const session = (await resolveSession(await createSession(host.id)))!
    const res = await deleteAccount(session, { fetch: okFetch([], 500) })
    expect(res).toEqual({ ok: true, partiesDeleted: 0, appleManual: true })
    expect(await count('hosts', 'id', host.id)).toBe(0)
  })

  it('flags the manual step for an Apple identity with no stored token, without calling Apple', async () => {
    const host = await signInWithIdentity({
      provider: 'apple',
      providerAccountId: 'a-' + rnd(12),
      email: email(),
      emailVerified: true,
      mayJoinExisting: true,
      mayCreate: true,
      name: null,
    })
    const session = (await resolveSession(await createSession(host.id)))!
    const calls: URLSearchParams[] = []
    expect(await deleteAccount(session, { fetch: okFetch(calls) })).toEqual({
      ok: true,
      partiesDeleted: 0,
      appleManual: true,
    })
    expect(calls).toHaveLength(0)
  })

  it('keeps the do-not-email list', async () => {
    const { host } = await signedInHost()
    await sb.from('email_suppressions').insert({ email: host.email })
    expect((await deleteAccount(host)).ok).toBe(true)
    expect(await count('email_suppressions', 'email', host.email)).toBe(1)
  })
})

dbDescribe('delete_host_if_unowned (0028)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('refuses while a party still names the host as owner, then deletes once none does', async () => {
    const { host } = await signedInHost()
    const p = await ownedParty(host.id)
    expect((await sb.rpc('delete_host_if_unowned', { p_host_id: host.id })).data).toBe('still_owned')
    expect(await count('hosts', 'id', host.id)).toBe(1)
    await sb.from('parties').delete().eq('id', p)
    expect((await sb.rpc('delete_host_if_unowned', { p_host_id: host.id })).data).toBe('deleted')
    expect(await count('hosts', 'id', host.id)).toBe(0)
    expect((await sb.rpc('delete_host_if_unowned', { p_host_id: host.id })).data).toBe('not_found')
  })
})

dbDescribe('the Apple revoke columns (0028)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('refuses a token without its client id', async () => {
    const appleSub = 'a-' + rnd(12)
    const host = await signInWithIdentity({
      provider: 'apple',
      providerAccountId: appleSub,
      email: email(),
      emailVerified: true,
      mayJoinExisting: true,
      mayCreate: true,
      name: null,
    })
    const { error } = await sb
      .from('host_identities')
      .update({ revoke_token: 'orphan' })
      .eq('provider_account_id', appleSub)
    expect(error).toBeTruthy()
    await sb.from('hosts').delete().eq('id', host.id)
  })

  it('stores the latest refresh token on each sign-in', async () => {
    const appleSub = 'a-' + rnd(12)
    const host = await signInWithIdentity({
      provider: 'apple',
      providerAccountId: appleSub,
      email: email(),
      emailVerified: true,
      mayJoinExisting: true,
      mayCreate: true,
      name: null,
    })
    await storeAppleRevokeToken(appleSub, 'first', 'com.yourparties.web')
    await storeAppleRevokeToken(appleSub, 'second', 'com.yourparties.web')
    const { data } = await sb
      .from('host_identities')
      .select('revoke_token, revoke_client_id')
      .eq('provider_account_id', appleSub)
      .single()
    expect(data).toEqual({ revoke_token: 'second', revoke_client_id: 'com.yourparties.web' })
    await sb.from('hosts').delete().eq('id', host.id)
  })
})
