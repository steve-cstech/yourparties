import { describe, it, expect, beforeAll, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// The outage case is one failing table behind the fault injector (test/helpers/
// faulty-client.ts); disarmed, every other call reaches the real database.
vi.mock('@/lib/supabase-server', () => import('../helpers/faulty-server-mock'))

import { disarm, faults } from '../helpers/faulty-client'
import {
  createLoginToken,
  consumeLoginToken,
  attachPartyToHost,
  createSession,
  resolveSession,
  deleteSession,
  listOwnedParties,
  hashToken,
  peekLoginToken,
} from '@/lib/host-auth'
import { getOwnedPartyBySlug, hostGuard } from '@/lib/parties'

// Runs against the real local Supabase; self-skips without the secret key.
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

async function makePartyRow(title = 'IT') {
  const slug = 'it' + rnd(8)
  const hostToken = 'h' + rnd(24)
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: hostToken, title })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, slug, hostToken }
}

async function makeParty(title = 'IT') {
  return (await makePartyRow(title)).id
}
const email = () => `Host.${rnd(8)}@Example.com`

dbDescribe('host sign-in links', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('signs in once, normalises the email, and stores only a hash', async () => {
    const addr = email()
    const raw = await createLoginToken(addr, null)

    const { data: stored } = await sb.from('host_login_tokens').select('token_hash, email').eq('token_hash', hashToken(raw)).single()
    expect(stored?.email).toBe(addr.toLowerCase())
    const { count: rawStored } = await sb.from('host_login_tokens').select('id', { count: 'exact', head: true }).eq('token_hash', raw)
    expect(rawStored).toBe(0)

    const first = await consumeLoginToken(raw)
    expect(first?.host.email).toBe(addr.toLowerCase())
    expect(await consumeLoginToken(raw)).toBeNull() // single use
  })

  it('reuses the same account for the same email', async () => {
    const addr = email()
    const a = await consumeLoginToken(await createLoginToken(addr, null))
    const b = await consumeLoginToken(await createLoginToken(addr.toUpperCase(), null))
    expect(a?.host.id).toBe(b?.host.id)
  })

  it('rejects an expired or unknown token', async () => {
    const raw = await createLoginToken(email(), null)
    await sb.from('host_login_tokens').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('token_hash', hashToken(raw))
    expect(await consumeLoginToken(raw)).toBeNull()
    expect(await consumeLoginToken('not-a-real-token')).toBeNull()
    expect(await consumeLoginToken('')).toBeNull()
  })

  it('only one of two concurrent confirmations wins', async () => {
    const raw = await createLoginToken(email(), null)
    const results = await Promise.all([consumeLoginToken(raw), consumeLoginToken(raw)])
    expect(results.filter(Boolean)).toHaveLength(1)
  })

  it('attaches the requested party on confirmation', async () => {
    const partyId = await makeParty('Mine')
    const res = await consumeLoginToken(await createLoginToken(email(), partyId))
    expect(res?.attached).toBe(true)
    const owned = await listOwnedParties(res!.host.id)
    expect(owned.map((p) => p.title)).toEqual(['Mine'])
  })

  it("never takes a party already owned by another account", async () => {
    const partyId = await makeParty()
    const owner = await consumeLoginToken(await createLoginToken(email(), partyId))
    const other = await consumeLoginToken(await createLoginToken(email(), partyId))
    expect(await attachPartyToHost(partyId, other!.host.id)).toBe(false)
    const { data } = await sb.from('parties').select('owner_id').eq('id', partyId).single()
    expect(data?.owner_id).toBe(owner!.host.id)
  })

  // The confirm page's "Saved to your account" must be true: `attached` says
  // whether the party is now this host's, not merely that the link named one.
  it('reports attached: null with no party, true when saved, true again for the same host, false for another', async () => {
    expect((await consumeLoginToken(await createLoginToken(email(), null)))?.attached).toBeNull()

    const partyId = await makeParty()
    const addr = email()
    const first = await consumeLoginToken(await createLoginToken(addr, partyId))
    expect(first?.attached).toBe(true)
    // Two tabs: the second confirmation for the same account is still "saved".
    const again = await consumeLoginToken(await createLoginToken(addr, partyId))
    expect(again?.host.id).toBe(first?.host.id)
    expect(again?.attached).toBe(true)
    expect(await attachPartyToHost(partyId, first!.host.id)).toBe(true)

    const other = await consumeLoginToken(await createLoginToken(email(), partyId))
    expect(other?.attached).toBe(false)
    const { data } = await sb.from('parties').select('owner_id').eq('id', partyId).single()
    expect(data?.owner_id).toBe(first!.host.id)
  })
})

// The confirm page shows whose account a link signs into, so a forwarded link
// can't quietly sign someone into a stranger's account. The peek never consumes.
dbDescribe('peekLoginToken', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('names the email of a live web link without consuming it', async () => {
    const addr = email()
    const raw = await createLoginToken(addr, null)
    expect(await peekLoginToken(raw)).toBe(addr.toLowerCase())
    expect(await peekLoginToken(raw)).toBe(addr.toLowerCase())
    expect((await consumeLoginToken(raw))?.host.email).toBe(addr.toLowerCase())
  })

  it('is null for a used, expired, app-bound, unknown or oversized token', async () => {
    const used = await createLoginToken(email(), null)
    await consumeLoginToken(used)
    expect(await peekLoginToken(used)).toBeNull()

    const expired = await createLoginToken(email(), null)
    await sb.from('host_login_tokens').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('token_hash', hashToken(expired))
    expect(await peekLoginToken(expired)).toBeNull()

    const appBound = await createLoginToken(email(), null, 'c'.repeat(43))
    expect(await peekLoginToken(appBound)).toBeNull()

    expect(await peekLoginToken('not-a-real-token')).toBeNull()
    expect(await peekLoginToken('')).toBeNull()
    expect(await peekLoginToken('x'.repeat(101))).toBeNull()
  })
})

dbDescribe('host sessions', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('resolves a live session, and not after sign-out or expiry', async () => {
    const res = await consumeLoginToken(await createLoginToken(email(), null))
    const raw = await createSession(res!.host.id)
    expect((await resolveSession(raw))?.id).toBe(res!.host.id)

    await deleteSession(raw)
    expect(await resolveSession(raw)).toBeNull()

    const raw2 = await createSession(res!.host.id)
    await sb.from('host_sessions').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('token_hash', hashToken(raw2))
    expect(await resolveSession(raw2)).toBeNull()
    expect(await resolveSession(undefined)).toBeNull()
  })

  it('returns the session id', async () => {
    const res = await consumeLoginToken(await createLoginToken(email(), null))
    const raw = await createSession(res!.host.id)
    const { data } = await sb.from('host_sessions').select('id').eq('token_hash', hashToken(raw)).single()
    expect((await resolveSession(raw))!.sessionId).toBe(data!.id)
  })

  // Push devices are tied to the session that registered them (0033), so signing
  // out, an Apple revocation or deleting the account stops that phone's pushes.
  it('a push device goes with its session, and with its account', async () => {
    const res = await consumeLoginToken(await createLoginToken(email(), null))
    const hostId = res!.host.id
    const device = async (raw: string) => {
      const { data: s } = await sb.from('host_sessions').select('id').eq('token_hash', hashToken(raw)).single()
      const { data, error } = await sb
        .from('host_devices')
        .insert({ host_id: hostId, session_id: s!.id, expo_push_token: `ExponentPushToken[${rnd(16)}]`, platform: 'ios' })
        .select('id')
        .single()
      if (error) throw new Error(error.message)
      return data.id as string
    }
    const raw = await createSession(hostId)
    const d1 = await device(raw)
    await deleteSession(raw)
    expect((await sb.from('host_devices').select('id').eq('id', d1)).data).toEqual([])

    const d2 = await device(await createSession(hostId))
    expect((await sb.from('push_tickets').insert({ ticket_id: 't-' + rnd(12), device_id: d2 })).error).toBeNull()
    expect((await sb.from('hosts').delete().eq('id', hostId)).error).toBeNull()
    expect((await sb.from('host_devices').select('id').eq('id', d2)).data).toEqual([])
    expect((await sb.from('push_tickets').select('ticket_id').eq('device_id', d2)).data).toEqual([])
  })

  // A database blip must not read as "signed out": the app would wipe its saved
  // session and the web would show a stranger's view of a signed-in page.
  it('throws when the lookup fails instead of answering null', async () => {
    const res = await consumeLoginToken(await createLoginToken(email(), null))
    const raw = await createSession(res!.host.id)
    faults.table = 'host_sessions'
    try {
      await expect(resolveSession(raw)).rejects.toThrow()
    } finally {
      disarm()
    }
    expect((await resolveSession(raw))?.id).toBe(res!.host.id)
  })
})

dbDescribe('listOwnedParties (the My parties summary)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('aggregates going / open items / photos per owned party and never the host token', async () => {
    const host = await consumeLoginToken(await createLoginToken(email(), null))
    const p = await makePartyRow('Summary party')
    await sb.from('parties').update({ owner_id: host!.host.id }).eq('id', p.id)
    await sb.from('rsvps').insert([
      { party_id: p.id, guest_token: 'g' + rnd(), guest_name: 'Sam', status: 'yes', party_size: 2 },
      { party_id: p.id, guest_token: 'g' + rnd(), guest_name: 'Jo', status: 'maybe', party_size: 1 },
    ])
    const { data: items } = await sb
      .from('items')
      .insert([
        { party_id: p.id, name: 'Buns', qty_needed: 2, sort: 1 },
        { party_id: p.id, name: 'Ice', qty_needed: 1, sort: 2 },
      ])
      .select('id, name')
    const ice = items!.find((i) => i.name === 'Ice')!
    await sb.from('claims').insert({ party_id: p.id, item_id: ice.id, guest_token: 'g' + rnd(), guest_name: 'Sam', qty: 1 })
    await sb.from('photos').insert({ party_id: p.id, guest_token: 'g' + rnd(), image_url: 'https://example.com/x.jpg' })

    const rows = await listOwnedParties(host!.host.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({
      title: 'Summary party',
      guest_slug: p.slug,
      starts_at: null,
      time_zone: null, // joined in from the party's own row; null = UK
      going_count: 2,
      open_items: 1,
      photo_count: 1,
    })
    expect(JSON.stringify(rows)).not.toContain(p.hostToken)
  })

  it('returns nothing for a host with no parties', async () => {
    expect(await listOwnedParties(randomUUID())).toEqual([])
  })
})

dbDescribe('getOwnedPartyBySlug (the session-side host capability)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('returns the row only for its owner', async () => {
    const p = await makePartyRow('Owned by me')
    const host = await consumeLoginToken(await createLoginToken(email(), null))
    await sb.from('parties').update({ owner_id: host!.host.id }).eq('id', p.id)

    expect((await getOwnedPartyBySlug(p.slug, host!.host.id))?.id).toBe(p.id)
    expect(await getOwnedPartyBySlug(p.slug, randomUUID())).toBeNull() // not this owner
  })

  it('never returns an unowned party or an unknown slug', async () => {
    const p = await makePartyRow()
    const host = await consumeLoginToken(await createLoginToken(email(), null))
    expect(await getOwnedPartyBySlug(p.slug, host!.host.id)).toBeNull() // owner_id is null
    expect(await getOwnedPartyBySlug('unknown-' + rnd(8), host!.host.id)).toBeNull()
  })
})

dbDescribe('hostGuard: host link OR signed-in owner', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('accepts a valid host link (token path)', async () => {
    const p = await makePartyRow()
    const fd = new FormData()
    fd.set('slug', p.slug)
    fd.set('host_token', p.hostToken)
    expect(await hostGuard(fd)).toEqual({ ok: true, slug: p.slug, hostToken: p.hostToken, partyId: p.id })
  })

  it('rejects a wrong host link even for a real slug', async () => {
    const p = await makePartyRow()
    const fd = new FormData()
    fd.set('slug', p.slug)
    fd.set('host_token', 'h' + rnd(24))
    expect(await hostGuard(fd)).toEqual({ ok: false, error: 'forbidden' })
  })

  it('rejects slug-only when there is no session', async () => {
    // The runner has no cookies (the next/headers stub returns none), so the
    // session branch finds no host and must refuse — an unowned/unauthenticated
    // caller never gets in. The owner-match leg itself is covered by the
    // getOwnedPartyBySlug tests above plus the browser walkthrough.
    const p = await makePartyRow()
    const fd = new FormData()
    fd.set('slug', p.slug)
    expect(await hostGuard(fd)).toEqual({ ok: false, error: 'forbidden' })
  })

  it('rejects an absent slug outright', async () => {
    expect(await hostGuard(new FormData())).toEqual({ ok: false, error: 'forbidden' })
  })
})
