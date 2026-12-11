import { describe, it, expect } from 'vitest'
import { consumeAppleNonce, consumeSessionHandoff, mintHandoff } from '@/lib/app-auth'
import { challengeFor, consumeLoginToken, createLoginToken, createSession, resolveSession } from '@/lib/host-auth'
import { appHostGuard, AppApiError } from '@/lib/app-api'
import { applyAppleNotification, signInWithIdentity, signOutAppleIdentity, unlinkAppleIdentity } from '@/lib/social-auth'
import { newAuthToken } from '@/lib/tokens'
import { POST as exchange } from '@/app/api/app/v1/auth/exchange/route'
import { POST as emailConfirm } from '@/app/api/app/v1/auth/email/confirm/route'
import { POST as emailRequest } from '@/app/api/app/v1/auth/email/request/route'
import { POST as signOut } from '@/app/api/app/v1/auth/sign-out/route'
import { GET as me, DELETE as deleteMe } from '@/app/api/app/v1/me/route'
import { POST as attach } from '@/app/api/app/v1/me/attach/route'
import { POST as appleNotifications } from '@/app/api/apple/notifications/route'
import { bearer, ctx, dbDescribe, newHost, newParty, request, rnd, sb } from './app-helpers'

// The native app's sign-in (Milestone 2), against the real local Supabase; self-skips
// without the secret key. The route handlers are called directly with a Request: the
// app API reads only headers, so there is no cookie jar to fake.

async function guardError(p: Promise<unknown>): Promise<AppApiError> {
  try {
    await p
  } catch (e) {
    if (e instanceof AppApiError) return e
    throw e
  }
  throw new Error('expected the guard to refuse')
}

dbDescribe('app sign-in', () => {
  describe('session handoffs', () => {
    it('redeem once, only with the verifier for their challenge', async () => {
      const host = await newHost()
      const verifier = newAuthToken()
      const code = await mintHandoff('session', { challenge: challengeFor(verifier), hostId: host.id })

      expect(await consumeSessionHandoff(code, newAuthToken())).toBeNull() // wrong verifier…
      expect(await consumeSessionHandoff(code, verifier)).toEqual(host) // …didn't burn it
      expect(await consumeSessionHandoff(code, verifier)).toBeNull() // single use
    })

    it('expire', async () => {
      const host = await newHost()
      const verifier = newAuthToken()
      const code = await mintHandoff('session', { challenge: challengeFor(verifier), hostId: host.id })
      await sb.from('app_handoffs').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('host_id', host.id)
      expect(await consumeSessionHandoff(code, verifier)).toBeNull()
    })

    it('let exactly one of two concurrent redeems win', async () => {
      const host = await newHost()
      const verifier = newAuthToken()
      const code = await mintHandoff('session', { challenge: challengeFor(verifier), hostId: host.id })
      const results = await Promise.all([consumeSessionHandoff(code, verifier), consumeSessionHandoff(code, verifier)])
      expect(results.filter(Boolean)).toHaveLength(1)
    })

    it('never cross kinds: a nonce is not a session code, and a session code is not a nonce', async () => {
      const host = await newHost()
      const verifier = newAuthToken()
      const nonce = await mintHandoff('apple_nonce')
      const code = await mintHandoff('session', { challenge: challengeFor(verifier), hostId: host.id })
      expect(await consumeSessionHandoff(nonce, verifier)).toBeNull()
      expect(await consumeAppleNonce(code)).toBe(false)
      expect(await consumeAppleNonce(nonce)).toBe(true)
      expect(await consumeAppleNonce(nonce)).toBe(false) // single use
    })

    it('sweep rows a day past expiry on the next mint, and keep recently expired ones', async () => {
      const old = await sb
        .from('app_handoffs')
        .insert({ code_hash: 'old-' + rnd(20), kind: 'apple_nonce', expires_at: new Date(Date.now() - 2 * 86400_000).toISOString() })
        .select('id')
        .single()
      const recent = await sb
        .from('app_handoffs')
        .insert({ code_hash: 'recent-' + rnd(20), kind: 'apple_nonce', expires_at: new Date(Date.now() - 3600_000).toISOString() })
        .select('id')
        .single()
      await mintHandoff('apple_nonce')
      expect((await sb.from('app_handoffs').select('id').eq('id', old.data!.id).maybeSingle()).data).toBeNull()
      expect((await sb.from('app_handoffs').select('id').eq('id', recent.data!.id).maybeSingle()).data).not.toBeNull()
    })
  })

  describe('emailed links are bound both ways', () => {
    it('the web confirm refuses an app link, without burning it', async () => {
      const verifier = newAuthToken()
      const raw = await createLoginToken(`app${rnd(8)}@example.com`, null, challengeFor(verifier))
      expect(await consumeLoginToken(raw)).toBeNull()
      expect(await consumeLoginToken(raw, { appVerifier: verifier })).not.toBeNull()
    })

    it('the app confirm refuses a web link and another device’s link', async () => {
      const web = await createLoginToken(`app${rnd(8)}@example.com`, null)
      expect(await consumeLoginToken(web, { appVerifier: newAuthToken() })).toBeNull()
      expect(await consumeLoginToken(web)).not.toBeNull()

      const app = await createLoginToken(`app${rnd(8)}@example.com`, null, challengeFor(newAuthToken()))
      expect(await consumeLoginToken(app, { appVerifier: newAuthToken() })).toBeNull()
    })
  })

  describe('the auth routes', () => {
    it('email request sends, and confirm returns a working session once', async () => {
      const email = `app${rnd(8)}@example.com`
      const verifier = newAuthToken()
      const sent = await emailRequest(request('/api/app/v1/auth/email/request', { body: { email, challenge: challengeFor(verifier) } }), ctx)
      expect(sent.status).toBe(200)
      const { data: row } = await sb.from('host_login_tokens').select('app_challenge').eq('email', email).single()
      expect(row?.app_challenge).toBe(challengeFor(verifier))

      // The emailed token itself only exists in the email, so mint a second one the same way.
      const token = await createLoginToken(email, null, challengeFor(verifier))
      const res = await emailConfirm(request('/api/app/v1/auth/email/confirm', { body: { token, verifier } }), ctx)
      expect(res.status).toBe(200)
      const body = (await res.json()) as { session: string; email: string }
      expect(body.email).toBe(email)
      expect((await resolveSession(body.session))?.email).toBe(email)

      const again = await emailConfirm(request('/api/app/v1/auth/email/confirm', { body: { token, verifier } }), ctx)
      expect(again.status).toBe(400)
      expect(((await again.json()) as { error: string }).error).toBe('link_expired')
    })

    it('email confirm refuses a web link', async () => {
      const token = await createLoginToken(`app${rnd(8)}@example.com`, null)
      const res = await emailConfirm(request('/api/app/v1/auth/email/confirm', { body: { token, verifier: newAuthToken() } }), ctx)
      expect(res.status).toBe(400)
    })

    it('exchange swaps a session code for a session, once, and refuses a nonce', async () => {
      const host = await newHost()
      const verifier = newAuthToken()
      const code = await mintHandoff('session', { challenge: challengeFor(verifier), hostId: host.id })
      const res = await exchange(request('/api/app/v1/auth/exchange', { body: { code, verifier } }), ctx)
      expect(res.status).toBe(200)
      const body = (await res.json()) as { session: string; email: string }
      expect(body.email).toBe(host.email)
      expect((await resolveSession(body.session))?.id).toBe(host.id)
      expect((await exchange(request('/api/app/v1/auth/exchange', { body: { code, verifier } }), ctx)).status).toBe(400)

      const nonce = await mintHandoff('apple_nonce')
      expect((await exchange(request('/api/app/v1/auth/exchange', { body: { code: nonce, verifier } }), ctx)).status).toBe(400)
    })

    it('sign-out ends the session, and is idempotent', async () => {
      const host = await newHost()
      const session = await createSession(host.id)
      expect((await signOut(request('/api/app/v1/auth/sign-out', { method: 'POST', headers: bearer(session) }), ctx)).status).toBe(200)
      expect(await resolveSession(session)).toBeNull()
      expect((await signOut(request('/api/app/v1/auth/sign-out', { method: 'POST', headers: bearer(session) }), ctx)).status).toBe(200)
      expect((await signOut(request('/api/app/v1/auth/sign-out', { method: 'POST' }), ctx)).status).toBe(200)
    })
  })

  describe('appHostGuard: the either/or rule through headers', () => {
    it('lets a valid host link decide alone', async () => {
      const party = await newParty()
      const g = await appHostGuard(request('/x', { headers: { 'x-host-token': party.token } }), party.slug)
      expect(g).toEqual({ ok: true, slug: party.slug, hostToken: party.token, partyId: party.id })
    })

    it('never rescues an invalid link with a session, even the owner’s', async () => {
      const host = await newHost()
      const mine = await newParty(host.id)
      const other = await newParty()
      const session = await createSession(host.id)
      const e = await guardError(
        appHostGuard(request('/x', { headers: { 'x-host-token': other.token, ...bearer(session) } }), mine.slug),
      )
      expect(e.status).toBe(403)
    })

    it('lets a session manage the parties its account owns, never an unowned or another’s', async () => {
      const a = await newHost()
      const b = await newHost()
      const ownedByA = await newParty(a.id)
      const ownedByB = await newParty(b.id)
      const unowned = await newParty()
      const session = await createSession(a.id)
      const g = await appHostGuard(request('/x', { headers: bearer(session) }), ownedByA.slug)
      expect(g).toEqual({ ok: true, slug: ownedByA.slug, hostToken: '', partyId: ownedByA.id })
      expect((await guardError(appHostGuard(request('/x', { headers: bearer(session) }), ownedByB.slug))).status).toBe(403)
      expect((await guardError(appHostGuard(request('/x', { headers: bearer(session) }), unowned.slug))).status).toBe(403)
    })

    it('refuses one party’s link on another party’s slug', async () => {
      const a = await newParty()
      const b = await newParty()
      const e = await guardError(appHostGuard(request('/x', { headers: { 'x-host-token': a.token } }), b.slug))
      expect(e.status).toBe(403)
    })

    it('refuses with nothing at all, and says when a sent session has expired', async () => {
      const party = await newParty()
      expect((await guardError(appHostGuard(request('/x'), party.slug))).status).toBe(403)
      const e = await guardError(appHostGuard(request('/x', { headers: bearer(newAuthToken()) }), party.slug))
      expect(e.code).toBe('session_expired')
    })
  })

  describe('/me', () => {
    it('returns the account and its parties, without host tokens', async () => {
      const host = await newHost()
      const party = await newParty(host.id)
      const res = await me(request('/api/app/v1/me', { headers: bearer(await createSession(host.id)) }), ctx)
      expect(res.status).toBe(200)
      const text = await res.text()
      expect(text).not.toContain(party.token)
      const body = JSON.parse(text) as { email: string; parties: { guest_slug: string }[] }
      expect(body.email).toBe(host.email)
      expect(body.parties.map((p) => p.guest_slug)).toEqual([party.slug])
    })

    it('is a 401 when signed out', async () => {
      const res = await me(request('/api/app/v1/me'), ctx)
      expect(res.status).toBe(401)
      expect(((await res.json()) as { error: string }).error).toBe('signed_out')
    })

    it('attach needs both the session and the link, and never takes another account’s party', async () => {
      const a = await newHost()
      const b = await newHost()
      const session = await createSession(a.id)
      const unowned = await newParty()
      const post = (headers: Record<string, string>, slug: string) =>
        attach(request('/api/app/v1/me/attach', { headers, body: { slug } }), ctx)

      expect((await post(bearer(session), unowned.slug)).status).toBe(403) // no link
      expect((await post({ 'x-host-token': unowned.token }, unowned.slug)).status).toBe(401) // no session
      const ok = await post({ ...bearer(session), 'x-host-token': unowned.token }, unowned.slug)
      expect(await ok.json()).toEqual({ ok: true, alreadySaved: false })
      expect((await sb.from('parties').select('owner_id').eq('id', unowned.id).single()).data?.owner_id).toBe(a.id)
      expect(await (await post({ ...bearer(session), 'x-host-token': unowned.token }, unowned.slug)).json()).toEqual({
        ok: true,
        alreadySaved: true,
      })

      const theirs = await newParty(b.id)
      const refused = await post({ ...bearer(session), 'x-host-token': theirs.token }, theirs.slug)
      expect(refused.status).toBe(409)
      expect((await sb.from('parties').select('owner_id').eq('id', theirs.id).single()).data?.owner_id).toBe(b.id)
    })

    it('DELETE needs a recent sign-in and the typed confirmation, then deletes the account and its parties', async () => {
      const host = await newHost()
      const party = await newParty(host.id)
      const session = await createSession(host.id)
      const del = (body: unknown) =>
        deleteMe(request('/api/app/v1/me', { method: 'DELETE', headers: bearer(session), body }), ctx)

      expect((await del({})).status).toBe(400)
      await sb
        .from('host_sessions')
        .update({ created_at: new Date(Date.now() - 11 * 60_000).toISOString() })
        .eq('host_id', host.id)
      const stale = await del({ confirm: 'DELETE' })
      expect(stale.status).toBe(403)
      expect(((await stale.json()) as { error: string }).error).toBe('reauth')

      await sb.from('host_sessions').update({ created_at: new Date().toISOString() }).eq('host_id', host.id)
      const verifier = newAuthToken()
      await mintHandoff('session', { challenge: challengeFor(verifier), hostId: host.id })
      const res = await del({ confirm: 'DELETE' })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true, partiesDeleted: 1, appleManual: false })
      expect((await sb.from('hosts').select('id').eq('id', host.id).maybeSingle()).data).toBeNull()
      expect((await sb.from('parties').select('id').eq('id', party.id).maybeSingle()).data).toBeNull()
      expect((await sb.from('app_handoffs').select('id').eq('host_id', host.id)).data).toEqual([])
    })
  })

  describe('Apple server-to-server notifications', () => {
    it('unlinkAppleIdentity signs the account out everywhere and removes the identity, and no-ops on an unknown sub', async () => {
      const host = await newHost()
      const sub = 'a-' + rnd(12)
      await sb.from('host_identities').insert({ host_id: host.id, provider: 'apple', provider_account_id: sub, email: host.email })
      const session = await createSession(host.id)
      await mintHandoff('session', { challenge: challengeFor(newAuthToken()), hostId: host.id })

      expect(await unlinkAppleIdentity(sub)).toBe(true)
      expect(await resolveSession(session)).toBeNull()
      expect((await sb.from('app_handoffs').select('id').eq('host_id', host.id)).data).toEqual([])
      expect((await sb.from('host_identities').select('id').eq('provider_account_id', sub)).data).toEqual([])
      expect((await sb.from('hosts').select('id').eq('id', host.id).maybeSingle()).data).not.toBeNull() // account kept
      expect(await unlinkAppleIdentity(sub)).toBe(false)
    })

    it('signOutAppleIdentity signs the account out everywhere but keeps the link, so the next Apple sign-in finds the same account', async () => {
      const host = await newHost()
      const sub = 'a-' + rnd(12)
      await sb.from('host_identities').insert({
        host_id: host.id,
        provider: 'apple',
        provider_account_id: sub,
        email: host.email,
        revoke_token: 'r'.repeat(40),
        revoke_client_id: 'com.yourparties.app',
      })
      const session = await createSession(host.id)
      await mintHandoff('session', { challenge: challengeFor(newAuthToken()), hostId: host.id })

      expect(await signOutAppleIdentity(sub)).toBe(true)
      expect(await resolveSession(session)).toBeNull()
      expect((await sb.from('app_handoffs').select('id').eq('host_id', host.id)).data).toEqual([])
      const { data: kept } = await sb
        .from('host_identities')
        .select('host_id, revoke_token, revoke_client_id')
        .eq('provider', 'apple')
        .eq('provider_account_id', sub)
      // Apple has already revoked the token; a later sign-in stores a fresh one.
      expect(kept).toEqual([{ host_id: host.id, revoke_token: null, revoke_client_id: null }])

      // Back on: the known (provider, sub) is the key, whatever address Apple now
      // shares and even where it may not create or join an account by email.
      const back = await signInWithIdentity({
        provider: 'apple',
        providerAccountId: sub,
        email: `relay${rnd(8)}@privaterelay.appleid.com`,
        emailVerified: true,
        mayJoinExisting: false,
        mayCreate: false,
        name: null,
      })
      expect(back.id).toBe(host.id)
      expect(await signOutAppleIdentity('a-' + rnd(12))).toBe(false)
    })

    it('applyAppleNotification: consent-revoked keeps the identity, account-delete removes it', async () => {
      const host = await newHost()
      const sub = 'a-' + rnd(12)
      await sb.from('host_identities').insert({ host_id: host.id, provider: 'apple', provider_account_id: sub, email: host.email })
      const identityRows = async () =>
        (await sb.from('host_identities').select('id').eq('provider', 'apple').eq('provider_account_id', sub)).data ?? []

      const first = await createSession(host.id)
      await applyAppleNotification({ type: 'consent-revoked', sub })
      expect(await resolveSession(first)).toBeNull()
      expect(await identityRows()).toHaveLength(1)

      const second = await createSession(host.id)
      await applyAppleNotification({ type: 'account-delete', sub })
      expect(await resolveSession(second)).toBeNull()
      expect(await identityRows()).toEqual([])
      expect((await sb.from('hosts').select('id').eq('id', host.id).maybeSingle()).data).not.toBeNull() // account kept
    })

    it('the route refuses an unsigned payload, and is a 404 until an Apple client is configured', async () => {
      const saved = { bundle: process.env.APPLE_BUNDLE_ID, client: process.env.APPLE_CLIENT_ID }
      process.env.APPLE_BUNDLE_ID = 'com.yourparties.app'
      try {
        const bad = await appleNotifications(request('/api/apple/notifications', { body: { payload: 'not.a.jwt' } }))
        expect(bad.status).toBe(400)
        process.env.APPLE_BUNDLE_ID = ''
        process.env.APPLE_CLIENT_ID = ''
        expect((await appleNotifications(request('/api/apple/notifications', { body: { payload: 'x' } }))).status).toBe(404)
      } finally {
        process.env.APPLE_BUNDLE_ID = saved.bundle ?? ''
        process.env.APPLE_CLIENT_ID = saved.client ?? ''
      }
    })
  })
})
