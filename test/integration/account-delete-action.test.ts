import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// The deleteMyAccount server action: its gate (session + typed DELETE), what it does
// to the session cookie and where each outcome lands. deleteAccount itself is
// covered in host-account.test.ts. Runs against the real local Supabase and
// self-skips without the secret key. Like create-party.test.ts, next/headers is a
// per-test cookie jar and redirect() throws its URL.

const h = vi.hoisted(() => {
  class Redirect extends Error {
    constructor(public url: string) {
      super('redirect ' + url)
    }
  }
  return { jar: new Map<string, string>(), Redirect }
})

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new h.Redirect(url)
  },
}))

vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))

import { deleteMyAccount } from '@/actions/account'
import { consumeLoginToken, createLoginToken, createSession, hashToken } from '@/lib/host-auth'
import { RECENT_SIGN_IN_MS } from '@/lib/host-account'
import { SESSION_COOKIE } from '@/lib/host-session'
import { signInWithIdentity } from '@/lib/social-auth'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

async function run(fields: Record<string, string>): Promise<string> {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  try {
    await deleteMyAccount(fd)
  } catch (e) {
    if (e instanceof h.Redirect) return e.url
    throw e
  }
  throw new Error('deleteMyAccount returned without redirecting')
}

async function signIn(): Promise<string> {
  const signedIn = await consumeLoginToken(await createLoginToken(`host.${rnd(8)}@example.com`, null))
  const raw = await createSession(signedIn!.host.id)
  h.jar.set(SESSION_COOKIE, raw)
  return signedIn!.host.id
}

async function ownedParty(ownerId: string) {
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: 'acdel' + rnd(10), host_token: 'h' + rnd(24), title: 'Mine', owner_id: ownerId })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return data.id as string
}

const exists = async (table: string, id: string) => {
  const { count } = await sb.from(table).select('*', { count: 'exact', head: true }).eq('id', id)
  return (count ?? 0) > 0
}

dbDescribe('deleteMyAccount', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  beforeEach(() => h.jar.clear())

  it('sends a signed-out visitor to the sign-in step', async () => {
    expect(await run({ confirm: 'DELETE' })).toBe('/account/delete')
  })

  it('refuses without the typed DELETE and changes nothing', async () => {
    const hostId = await signIn()
    const p = await ownedParty(hostId)
    for (const confirm of ['', 'delete', 'yes']) {
      expect(await run({ confirm })).toBe('/account/delete?error=confirm')
    }
    expect(await run({})).toBe('/account/delete?error=confirm')
    expect(await exists('hosts', hostId)).toBe(true)
    expect(await exists('parties', p)).toBe(true)
    expect(h.jar.has(SESSION_COOKIE)).toBe(true)
  })

  it('asks a stale session to sign in again, keeping its cookie', async () => {
    const hostId = await signIn()
    const old = new Date(Date.now() - RECENT_SIGN_IN_MS - 1000).toISOString()
    await sb
      .from('host_sessions')
      .update({ created_at: old })
      .eq('token_hash', hashToken(h.jar.get(SESSION_COOKIE)!))
    expect(await run({ confirm: 'DELETE' })).toBe('/account/delete?error=reauth')
    expect(await exists('hosts', hostId)).toBe(true)
    expect(h.jar.has(SESSION_COOKIE)).toBe(true)
  })

  it('deletes the account and its parties, clears the cookie and confirms', async () => {
    const hostId = await signIn()
    const p = await ownedParty(hostId)
    expect(await run({ confirm: ' DELETE ' })).toBe('/account/deleted')
    expect(await exists('hosts', hostId)).toBe(false)
    expect(await exists('parties', p)).toBe(false)
    expect(h.jar.has(SESSION_COOKIE)).toBe(false)
  })

  it('tells an Apple user with no stored token to remove the app by hand', async () => {
    const host = await signInWithIdentity({
      provider: 'apple',
      providerAccountId: 'a-' + rnd(12),
      email: `host.${rnd(8)}@example.com`,
      emailVerified: true,
      mayJoinExisting: true,
      mayCreate: true,
      name: null,
    })
    h.jar.set(SESSION_COOKIE, await createSession(host.id))
    expect(await run({ confirm: 'DELETE' })).toBe('/account/deleted?apple=1')
    expect(await exists('hosts', host.id)).toBe(false)
  })
})
