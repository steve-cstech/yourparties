import { describe, it, expect, beforeAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createParty } from '@/actions/create-party'
import { DEMO_SLUG } from '@/lib/demo'
import { folderNames, uploadMarkedSet } from '../helpers/image-set'

// Integration tests run against the REAL local Supabase (no mocks). They exercise
// the claim/unclaim RPCs and RLS exactly as the server actions do. They self-skip
// if SUPABASE_SECRET_KEY isn't configured (e.g. CI with no DB).
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const PUB = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY

const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 12) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

async function makeParty() {
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: 'it' + rnd(8), host_token: 'h' + rnd(24), title: 'IT' })
    .select('id')
    .single()
  if (error) throw new Error('makeParty: ' + error.message)
  return data.id as string
}
// Like makeParty, but with a caller-chosen slug/host_token — the host actions need
// both halves of the capability to build their FormData.
async function makePartyAs(slug: string, hostToken: string, title = 'IT') {
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: hostToken, title })
    .select('id')
    .single()
  if (error) throw new Error('makePartyAs: ' + error.message)
  return data.id as string
}
async function makePhoto(partyId: string, extra: Record<string, unknown> = {}) {
  const { data, error } = await sb
    .from('photos')
    .insert({ party_id: partyId, image_url: 'https://example.com/x.jpg', ...extra })
    .select('id')
    .single()
  if (error) throw new Error('makePhoto: ' + error.message)
  return data.id as string
}
async function makeItem(partyId: string, qty: number) {
  const { data, error } = await sb
    .from('items')
    .insert({ party_id: partyId, name: 'item', qty_needed: qty })
    .select('id')
    .single()
  if (error) throw new Error('makeItem: ' + error.message)
  return data.id as string
}
async function claim(itemId: string, partyId: string, qty: number, token = 'g' + rnd(12)) {
  const { data, error } = await sb.rpc('claim_item', {
    p_item_id: itemId, p_party_id: partyId, p_guest_token: token, p_guest_name: 'G', p_qty: qty,
  })
  if (error) throw new Error('claim_item: ' + error.message)
  return data as { ok: boolean; claim_id?: string; reason?: string; remaining?: number }
}
async function unclaim(claimId: string, partyId: string, token: string, isHost = false) {
  const { data, error } = await sb.rpc('unclaim_item', {
    p_claim_id: claimId, p_party_id: partyId, p_guest_token: token, p_is_host: isHost,
  })
  if (error) throw new Error('unclaim_item: ' + error.message)
  return data as { ok: boolean }
}
async function updateClaim(claimId: string, partyId: string, token: string, qty: number) {
  const { data, error } = await sb.rpc('update_claim', {
    p_claim_id: claimId, p_party_id: partyId, p_guest_token: token, p_qty: qty,
  })
  if (error) throw new Error('update_claim: ' + error.message)
  return data as { ok: boolean; reason?: string; remaining?: number; item_id?: string; from_qty?: number }
}

async function setItemQty(itemId: string, partyId: string, qty: number, perGuests: number | null = null, setRule = false) {
  const { data, error } = await sb.rpc('set_item_qty', {
    p_item_id: itemId, p_party_id: partyId, p_qty: qty, p_per_guests: perGuests, p_set_rule: setRule,
  })
  if (error) throw new Error('set_item_qty: ' + error.message)
  return data as { ok: boolean; reason?: string; qty_needed?: number; claimed?: number }
}
async function itemRow(itemId: string) {
  const { data, error } = await sb.from('items').select('qty_needed, per_guests').eq('id', itemId).single()
  if (error) throw new Error('itemRow: ' + error.message)
  return data as { qty_needed: number; per_guests: number | null }
}

dbDescribe('claim_item (overclaim-proof + split)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('lets exactly one of two concurrent last-unit claims win', async () => {
    const party = await makeParty()
    const item = await makeItem(party, 1)
    const [a, b] = await Promise.all([claim(item, party, 1), claim(item, party, 1)])
    expect([a, b].filter((r) => r.ok).length).toBe(1)
    const { data } = await sb.from('claims').select('qty').eq('item_id', item)
    expect(data?.length).toBe(1)
    expect((data ?? []).reduce((s, c) => s + (c.qty as number), 0)).toBeLessThanOrEqual(1)
  })

  it('supports splitting but refuses to over-claim the remainder', async () => {
    const party = await makeParty()
    const item = await makeItem(party, 3)
    const [a, b] = await Promise.all([claim(item, party, 2), claim(item, party, 2)])
    expect([a, b].filter((r) => r.ok).length).toBe(1) // 2+2 > 3 → only one fits
    expect((await claim(item, party, 1)).ok).toBe(true) // fills the last unit
    expect((await claim(item, party, 1)).ok).toBe(false) // now full
  })
})

dbDescribe('unclaim_item (ownership + party scope)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('allows the owner to unclaim but not a stranger', async () => {
    const party = await makeParty()
    const item = await makeItem(party, 1)
    const token = 'g' + rnd(12)
    const c = await claim(item, party, 1, token)
    expect((await unclaim(c.claim_id as string, party, 'wrong-token')).ok).toBe(false)
    expect((await unclaim(c.claim_id as string, party, token)).ok).toBe(true)
  })

  it('lets a host bypass ownership within their own party', async () => {
    const party = await makeParty()
    const item = await makeItem(party, 1)
    const c = await claim(item, party, 1)
    expect((await unclaim(c.claim_id as string, party, '', true)).ok).toBe(true)
  })

  it('CANNOT delete a claim from another party, even as host (IDOR guard)', async () => {
    const partyA = await makeParty()
    const itemA = await makeItem(partyA, 1)
    const cA = await claim(itemA, partyA, 1)
    const partyB = await makeParty() // attacker holds host capability for B only

    const res = await unclaim(cA.claim_id as string, partyB, '', true)
    expect(res.ok).toBe(false)

    const { data } = await sb.from('claims').select('id').eq('id', cA.claim_id as string).maybeSingle()
    expect(data).toBeTruthy() // A's claim survives the cross-party attempt
  })
})

dbDescribe('update_claim (ownership + overclaim + consolidation)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('resizes the owner claim and reports the true remaining', async () => {
    const party = await makeParty()
    const item = await makeItem(party, 10)
    const token = 'g' + rnd(12)
    const c = await claim(item, party, 4, token)
    const res = await updateClaim(c.claim_id as string, party, token, 6)
    expect(res).toMatchObject({ ok: true, remaining: 4, item_id: item, from_qty: 4 })
    const { data } = await sb.from('claims').select('qty').eq('id', c.claim_id as string).single()
    expect(data?.qty).toBe(6)
  })

  it('refuses a resize that would over-claim, with the real remaining', async () => {
    const party = await makeParty()
    const item = await makeItem(party, 5)
    const other = 'ga' + rnd(10)
    const mine = 'gb' + rnd(10)
    await claim(item, party, 3, other) // another guest holds 3 of 5
    const c = await claim(item, party, 1, mine)
    const res = await updateClaim(c.claim_id as string, party, mine, 3)
    expect(res.ok).toBe(false)
    expect(res.reason).toBe('not_enough_left')
    expect(res.remaining).toBe(2)
    // The failed resize changed nothing.
    const { data } = await sb.from('claims').select('qty').eq('id', c.claim_id as string).single()
    expect(data?.qty).toBe(1)
  })

  it('rejects a stranger, another party, and bad qty', async () => {
    const party = await makeParty()
    const item = await makeItem(party, 5)
    const token = 'g' + rnd(12)
    const c = await claim(item, party, 1, token)
    expect((await updateClaim(c.claim_id as string, party, 'wrong-token', 2)).reason).toBe('not_found_or_not_owner')
    const partyB = await makeParty()
    expect((await updateClaim(c.claim_id as string, partyB, token, 2)).reason).toBe('not_found_or_not_owner')
    expect((await updateClaim(c.claim_id as string, party, token, 0)).reason).toBe('bad_qty')
    const { data } = await sb.from('claims').select('qty').eq('id', c.claim_id as string).single()
    expect(data?.qty).toBe(1) // none of the above touched the row
  })

  it('folds the token’s legacy duplicate claims into the updated one', async () => {
    const party = await makeParty()
    const item = await makeItem(party, 10)
    const token = 'g' + rnd(12)
    const a = await claim(item, party, 4, token)
    const b = await claim(item, party, 3, token) // old UI allowed a second row
    const res = await updateClaim(a.claim_id as string, party, token, 8)
    expect(res).toMatchObject({ ok: true, remaining: 2, from_qty: 7 })
    const { data } = await sb.from('claims').select('id, qty, guest_token').eq('item_id', item)
    expect(data?.length).toBe(1)
    expect(data?.[0]).toMatchObject({ id: a.claim_id, qty: 8 })
  })

  it('serialises two concurrent resizes of the same guest’s duplicates (no deadlock)', async () => {
    const party = await makeParty()
    const item = await makeItem(party, 10)
    const token = 'g' + rnd(12)
    const a = await claim(item, party, 2, token)
    const b = await claim(item, party, 2, token)
    const results = await Promise.all([
      updateClaim(a.claim_id as string, party, token, 5),
      updateClaim(b.claim_id as string, party, token, 6),
    ])
    // Whichever runs second finds its row already folded away.
    expect(results.filter((r) => r.ok).length).toBe(1)
    const { data } = await sb.from('claims').select('qty').eq('item_id', item)
    expect(data?.length).toBe(1)
  })

  it('serialises a resize against a racing claim (never over-claims)', async () => {
    const party = await makeParty()
    const item = await makeItem(party, 4)
    const tokenA = 'ga' + rnd(10)
    const tokenB = 'gb' + rnd(10)
    const a = await claim(item, party, 1, tokenA) // 3 free
    // A wants to grow into all 3 free units; B tries to claim all 3 at once.
    const [up, cl] = await Promise.all([
      updateClaim(a.claim_id as string, party, tokenA, 4),
      claim(item, party, 3, tokenB),
    ])
    expect(up.ok).not.toBe(cl.ok) // exactly one fits
    const { data } = await sb.from('claims').select('qty').eq('item_id', item)
    const total = data?.reduce((s, r) => s + r.qty, 0)
    expect(total).toBe(4) // the winner filled the item, never more
  })
})

dbDescribe('set_item_qty (floors at claimed + party scope + rule)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('sets the amount and leaves the rule alone unless asked', async () => {
    const party = await makeParty()
    const item = await makeItem(party, 5)
    expect(await setItemQty(item, party, 8)).toMatchObject({ ok: true, qty_needed: 8, claimed: 0 })
    expect(await itemRow(item)).toEqual({ qty_needed: 8, per_guests: null })
    expect(await setItemQty(item, party, 8, 4, true)).toMatchObject({ ok: true, qty_needed: 8 })
    expect(await itemRow(item)).toEqual({ qty_needed: 8, per_guests: 4 })
    // set_rule false: per_guests is ignored, the rule stays.
    await setItemQty(item, party, 9, 2, false)
    expect(await itemRow(item)).toEqual({ qty_needed: 9, per_guests: 4 })
    // set_rule true with null clears it.
    await setItemQty(item, party, 9, null, true)
    expect(await itemRow(item)).toEqual({ qty_needed: 9, per_guests: null })
  })

  it('never sets the amount below what guests have claimed', async () => {
    const party = await makeParty()
    const item = await makeItem(party, 10)
    await claim(item, party, 4)
    await claim(item, party, 3)
    expect(await setItemQty(item, party, 2)).toMatchObject({ ok: true, qty_needed: 7, claimed: 7 })
    expect((await itemRow(item)).qty_needed).toBe(7)
  })

  it('refuses an item from another party and changes nothing', async () => {
    const partyA = await makeParty()
    const itemA = await makeItem(partyA, 5)
    const partyB = await makeParty() // the caller holds B's capability only
    expect(await setItemQty(itemA, partyB, 50, 1, true)).toEqual({ ok: false, reason: 'item_not_found' })
    expect(await itemRow(itemA)).toEqual({ qty_needed: 5, per_guests: null })
  })

  it('refuses a bad amount or rule without touching the row', async () => {
    const party = await makeParty()
    const item = await makeItem(party, 5)
    expect((await setItemQty(item, party, -1)).reason).toBe('bad_qty')
    expect((await setItemQty(item, party, 5, 0, true)).reason).toBe('bad_rule')
    expect((await setItemQty(item, party, 5, 1001, true)).reason).toBe('bad_rule')
    expect(await itemRow(item)).toEqual({ qty_needed: 5, per_guests: null })
  })

  it('a racing claim_item never leaves claims above the amount', async () => {
    const party = await makeParty()
    for (let round = 0; round < 15; round++) {
      const item = await makeItem(party, 6)
      await claim(item, party, 2)
      // Shrink to 2 while three guests each try to claim 2 of the 4 still free.
      await Promise.all([
        setItemQty(item, party, 2),
        claim(item, party, 2),
        claim(item, party, 2),
        claim(item, party, 2),
      ])
      const { qty_needed } = await itemRow(item)
      const { data } = await sb.from('claims').select('qty').eq('item_id', item)
      const total = (data ?? []).reduce((s, r) => s + (r.qty as number), 0)
      expect(total).toBeLessThanOrEqual(qty_needed)
      expect(qty_needed).toBeLessThanOrEqual(6) // a claim that won first is floored, never more than it
    }
  })
})

const rlsDescribe = SECRET && PUB ? describe : describe.skip
rlsDescribe('RLS default-deny (publishable/anon key)', () => {
  // Every table must refuse the publishable key outright (a permission error, not
  // just zero rows) — RLS is the backstop, the missing grant is the control.
  const TABLES = [
    'parties', 'items', 'claims', 'rsvps', 'songs', 'events', 'photos',
    'announcements', 'email_sends', 'hosts', 'host_login_tokens', 'host_sessions',
    'host_identities', 'app_handoffs',
    'reports',
    'email_suppressions', 'party_guest_blocks', 'host_devices', 'push_tickets',
    'date_options', 'date_votes',
  ]

  it('denies select and insert on every table', async () => {
    const anon = createClient(URL, PUB as string, { auth: { persistSession: false } })
    const secret = createClient(URL, SECRET as string, { auth: { persistSession: false } })
    for (const t of TABLES) {
      // Prove the table exists first: PostgREST reports an unknown table as an error
      // too, so without this a typo in the list above would pass as "denied".
      expect((await secret.from(t).select('*').limit(1)).error, `secret select ${t}`).toBeNull()
      expect((await anon.from(t).select('*').limit(1)).error, `anon select ${t}`).toBeTruthy()
    }
    expect((await anon.from('parties').insert({ guest_slug: 'x' + rnd(6), host_token: 'x', title: 'x' })).error).toBeTruthy()
    // A leaked publishable key must not be able to unsubscribe (or un-unsubscribe) anyone.
    expect((await anon.from('email_suppressions').insert({ email: `x${rnd(6)}@example.com` })).error).toBeTruthy()
  })

  it('denies executing the SECURITY DEFINER RPCs', async () => {
    const anon = createClient(URL, PUB as string, { auth: { persistSession: false } })
    const zero = '00000000-0000-0000-0000-000000000000'
    const claim = await anon.rpc('claim_item', {
      p_item_id: zero, p_party_id: zero, p_guest_token: 'x', p_guest_name: 'x', p_qty: 1,
    })
    expect(claim.error).toBeTruthy()
    const unclaim = await anon.rpc('unclaim_item', {
      p_claim_id: zero, p_party_id: zero, p_guest_token: 'x', p_is_host: true,
    })
    expect(unclaim.error).toBeTruthy()
    const update = await anon.rpc('update_claim', {
      p_claim_id: zero, p_party_id: zero, p_guest_token: 'x', p_qty: 1,
    })
    expect(update.error).toBeTruthy()
    const setQty = await anon.rpc('set_item_qty', {
      p_item_id: zero, p_party_id: zero, p_qty: 1, p_per_guests: null, p_set_rule: false,
    })
    expect(setQty.error).toBeTruthy()
  })
})

async function runCreateParty(fd: FormData) {
  // createParty redirects on success, which throws NEXT_REDIRECT.
  try {
    await createParty(fd)
  } catch (e) {
    const digest = (e as { digest?: string })?.digest ?? ''
    if (!digest.startsWith('NEXT_REDIRECT')) throw e
    return
  }
  throw new Error('createParty did not redirect')
}

const demoDescribe = SECRET && DEMO_SLUG ? describe : describe.skip
demoDescribe('createParty from the demo party is not attributed', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('records no origin and no conversion, but flags from_demo', async () => {
    const title = 'Demo remix ' + rnd(8)
    const fd = new FormData()
    fd.set('title', title)
    fd.set('template_key', 'bbq')
    fd.set('from', DEMO_SLUG as string)
    await runCreateParty(fd)

    const { data: party } = await sb
      .from('parties')
      .select('id, origin_party_id, origin_guest_token')
      .eq('title', title)
      .single()
    expect(party?.origin_party_id).toBeNull()
    expect(party?.origin_guest_token).toBeNull()

    const { data: events } = await sb.from('events').select('name, props').eq('party_id', party!.id)
    expect(events?.map((e) => e.name)).toEqual(['party_created'])
    expect(events?.[0]?.props).toMatchObject({ from_demo: true, is_origin_conversion: false })
  })
})

dbDescribe('createParty remix copies the origin bring-list', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  async function makeOrigin() {
    const slug = 'it' + rnd(8)
    const { data: origin } = await sb
      .from('parties')
      .insert({ guest_slug: slug, host_token: 'h' + rnd(24), title: 'Origin', template_key: 'bbq' })
      .select('id')
      .single()
    await sb.from('items').insert([
      { party_id: origin!.id, name: 'Halloumi', qty_needed: 6, sort: 0 },
      { party_id: origin!.id, name: 'Ice', qty_needed: 2, sort: 1 },
    ])
    const { data: ice } = await sb.from('items').select('id').eq('party_id', origin!.id).eq('name', 'Ice').single()
    await claim(ice!.id as string, origin!.id as string, 1)
    return slug
  }

  async function itemsOf(title: string) {
    const { data: party } = await sb.from('parties').select('id').eq('title', title).single()
    const { data: items } = await sb
      .from('items')
      .select('id, name, qty_needed')
      .eq('party_id', party!.id)
      .order('sort')
    const { count } = await sb
      .from('claims')
      .select('id', { count: 'exact', head: true })
      .eq('party_id', party!.id)
    return { items: items ?? [], claims: count ?? 0 }
  }

  it("copies the origin's items (not its claims) when the starter list is unchanged", async () => {
    const from = await makeOrigin()
    const title = 'Remix ' + rnd(8)
    const fd = new FormData()
    fd.set('title', title)
    fd.set('template_key', 'bbq')
    fd.set('from', from)
    await runCreateParty(fd)

    const { items, claims } = await itemsOf(title)
    expect(items.map((i) => [i.name, i.qty_needed])).toEqual([['Halloumi', 6], ['Ice', 2]])
    expect(claims).toBe(0)
  })

  it('uses the chosen template when the remixer picks a different starter list', async () => {
    const from = await makeOrigin()
    const title = 'Remix ' + rnd(8)
    const fd = new FormData()
    fd.set('title', title)
    fd.set('template_key', 'birthday')
    fd.set('from', from)
    await runCreateParty(fd)

    const { items } = await itemsOf(title)
    expect(items.map((i) => i.name)).not.toContain('Halloumi')
  })
})

dbDescribe('Your turn next columns (migration 0040)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('defaults to not passed on, continuing nothing, not shown', async () => {
    const partyId = await makeParty()
    const { data } = await sb.from('parties').select('pass_on_at, continues_party_id, show_on_previous').eq('id', partyId).single()
    expect(data).toEqual({ pass_on_at: null, continues_party_id: null, show_on_previous: false })
  })

  it('refuses a party continuing itself or a party that does not exist', async () => {
    const partyId = await makeParty()
    expect((await sb.from('parties').update({ continues_party_id: partyId }).eq('id', partyId)).error?.code).toBe('23514')
    expect((await sb.from('parties').update({ continues_party_id: crypto.randomUUID() }).eq('id', partyId)).error?.code).toBe('23503')
  })

  it('deleting the continued party sets the link null and keeps the new party', async () => {
    const oldId = await makeParty()
    const newId = await makeParty()
    await sb.from('parties').update({ continues_party_id: oldId, show_on_previous: true }).eq('id', newId)
    expect((await sb.from('parties').delete().eq('id', oldId)).error).toBeNull()
    const { data } = await sb.from('parties').select('continues_party_id').eq('id', newId).single()
    expect(data?.continues_party_id).toBeNull()
  })
})

dbDescribe('Spotify export columns + events (migration 0004)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('persists and reads back the three spotify_* columns', async () => {
    const partyId = await makeParty()
    const url = 'https://open.spotify.com/playlist/abc123'
    const syncedAt = new Date().toISOString()
    const { error: upErr } = await sb
      .from('parties')
      .update({
        spotify_playlist_id: 'abc123',
        spotify_playlist_url: url,
        spotify_synced_at: syncedAt,
      })
      .eq('id', partyId)
    expect(upErr).toBeNull()

    const { data } = await sb
      .from('parties')
      .select('spotify_playlist_id, spotify_playlist_url, spotify_synced_at')
      .eq('id', partyId)
      .single()
    expect(data?.spotify_playlist_id).toBe('abc123')
    expect(data?.spotify_playlist_url).toBe(url)
    expect(data?.spotify_synced_at).toBeTruthy()
  })

  it('still accepts a token-only party insert (spotify columns are nullable)', async () => {
    // makeParty inserts no spotify_* columns; if it succeeds the nullability
    // contract holds.
    const partyId = await makeParty()
    const { data } = await sb
      .from('parties')
      .select('spotify_playlist_id, spotify_synced_at')
      .eq('id', partyId)
      .single()
    expect(data?.spotify_playlist_id).toBeNull()
    expect(data?.spotify_synced_at).toBeNull()
  })

  it('accepts the new event names and rejects a bogus one (CHECK was extended)', async () => {
    const partyId = await makeParty()
    for (const name of ['spotify_export_started', 'spotify_export_completed', 'spotify_export_failed']) {
      const { error } = await sb.from('events').insert({ name, party_id: partyId })
      expect(error).toBeNull()
    }
    const { error: bad } = await sb.from('events').insert({ name: 'spotify_bogus', party_id: partyId })
    expect(bad).toBeTruthy()
  })
})

dbDescribe('addPhoto — the wall only takes uploads once the party is over', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  // The runner has no cookies (test/stubs/next-headers.ts), so getGuestToken is
  // always null here. That's why these assert the EXACT message: a bare ok:false
  // would pass on the "lost your session" branch whether or not the gate exists.
  const CLOSED = { ok: false, error: 'The photo wall opens after the party.' }
  const NO_SESSION = { ok: false, error: 'We lost your session. Refresh the page and try again.' }

  async function attempt(startsAt: string | null) {
    const { addPhoto } = await import('@/actions/photos')
    const slug = 'it' + rnd(8)
    const partyId = await makePartyAs(slug, 'h' + rnd(24))
    await sb.from('parties').update({ starts_at: startsAt }).eq('id', partyId)
    const fd = new FormData()
    fd.set('slug', slug)
    fd.set('photo', new File([new Uint8Array([1, 2, 3])], 'x.jpg', { type: 'image/jpeg' }))
    return addPhoto(fd)
  }

  it('refuses a party that has not happened yet', async () => {
    expect(await attempt(new Date(Date.now() + 86_400_000).toISOString())).toEqual(CLOSED)
  })

  it('refuses a party with no start time (its wall never renders)', async () => {
    expect(await attempt(null)).toEqual(CLOSED)
  })

  it('lets a finished party through the gate (it then stops at the session check)', async () => {
    expect(await attempt(new Date(Date.now() - 3 * 86_400_000).toISOString())).toEqual(NO_SESSION)
  })
})

dbDescribe('deletePhotoWithFile — one file-first path for every photo delete', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  // A real object in the real bucket plus a row pointing at it.
  async function storedPhoto(partyId: string, guestToken: string) {
    const path = `${partyId}/${rnd(8)}.jpg`
    const { error } = await sb.storage.from('party-photos').upload(path, Buffer.from('x'), { contentType: 'image/jpeg' })
    if (error) throw new Error(error.message)
    const url = sb.storage.from('party-photos').getPublicUrl(path).data.publicUrl
    const photoId = await makePhoto(partyId, { image_url: url, guest_token: guestToken })
    return { photoId, url }
  }
  const rowExists = async (id: string) =>
    !!(await sb.from('photos').select('id').eq('id', id).maybeSingle()).data
  const served = async (url: string) => (await fetch(url)).status === 200

  it("removes the uploader's own photo — file and row", async () => {
    const { deletePhotoWithFile } = await import('@/lib/storage')
    const partyId = await makeParty()
    const { photoId, url } = await storedPhoto(partyId, 'g-owner')
    expect(await served(url)).toBe(true)

    expect(await deletePhotoWithFile(sb, { partyId, photoId, guestToken: 'g-owner' })).toEqual({ ok: true })
    expect(await rowExists(photoId)).toBe(false)
    expect(await served(url)).toBe(false)
  })

  it("refuses someone else's photo for a guest and leaves file and row alone", async () => {
    const { deletePhotoWithFile } = await import('@/lib/storage')
    const partyId = await makeParty()
    const { photoId, url } = await storedPhoto(partyId, 'g-owner')

    expect(await deletePhotoWithFile(sb, { partyId, photoId, guestToken: 'g-other' })).toMatchObject({
      ok: false,
      reason: 'forbidden',
    })
    expect(await rowExists(photoId)).toBe(true)
    expect(await served(url)).toBe(true)
  })

  it('lets a host (no guest token) remove any photo — file and row', async () => {
    const { deletePhotoWithFile } = await import('@/lib/storage')
    const partyId = await makeParty()
    const { photoId, url } = await storedPhoto(partyId, 'g-someone')

    expect(await deletePhotoWithFile(sb, { partyId, photoId })).toEqual({ ok: true })
    expect(await rowExists(photoId)).toBe(false)
    expect(await served(url)).toBe(false)
  })

  it('removes a marked photo with every variant, and leaves a neighbour alone', async () => {
    const { deletePhotoWithFile } = await import('@/lib/storage')
    const partyId = await makeParty()
    const set = await uploadMarkedSet(sb, 'party-photos', partyId, 'photo', rnd(8))
    const other = await uploadMarkedSet(sb, 'party-photos', partyId, 'photo', rnd(8))
    expect(set.names).toHaveLength(3)
    const photoId = await makePhoto(partyId, { image_url: set.url, guest_token: 'g-owner' })
    expect(await folderNames(sb, 'party-photos', partyId)).toEqual([...set.names, ...other.names].sort())

    expect(await deletePhotoWithFile(sb, { partyId, photoId, guestToken: 'g-owner' })).toEqual({ ok: true })
    expect(await rowExists(photoId)).toBe(false)
    expect(await folderNames(sb, 'party-photos', partyId)).toEqual(other.names)
  })

  it("matches nothing for another party's photo id (IDOR guard)", async () => {
    const { deletePhotoWithFile } = await import('@/lib/storage')
    const mine = await makeParty()
    const theirs = await makeParty()
    const { photoId, url } = await storedPhoto(theirs, 'g-x')

    expect(await deletePhotoWithFile(sb, { partyId: mine, photoId })).toMatchObject({ ok: false, reason: 'not_found' })
    expect(await rowExists(photoId)).toBe(true)
    expect(await served(url)).toBe(true)
  })
})

dbDescribe('hostDeletePhoto — host can remove any guest photo, scoped to the party', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('lets the host delete a photo they did not upload', async () => {
    const { hostDeletePhoto } = await import('@/actions/host')
    const slug = 'it' + rnd(8)
    const hostToken = 'h' + rnd(24)
    const partyId = await makePartyAs(slug, hostToken)

    // A guest photo owned by someone else's token, with a non-storage URL so the
    // storage cleanup is a no-op (bucketPathFromUrl returns null).
    const photoId = await makePhoto(partyId, {
      guest_token: 'g' + rnd(12),
      added_by_name: 'Someone Else',
      image_url: 'https://example.com/not-in-a-bucket.jpg',
    })

    const fd = new FormData()
    fd.set('slug', slug)
    fd.set('host_token', hostToken)
    fd.set('photo_id', photoId)
    expect(await hostDeletePhoto(fd)).toEqual({ ok: true })

    const { data: after } = await sb.from('photos').select('id').eq('id', photoId).maybeSingle()
    expect(after).toBeNull()
  })

  it('refuses a wrong host_token', async () => {
    const { hostDeletePhoto } = await import('@/actions/host')
    const slug = 'it' + rnd(8)
    const partyId = await makePartyAs(slug, 'h' + rnd(24))
    const photoId = await makePhoto(partyId)

    const fd = new FormData()
    fd.set('slug', slug)
    fd.set('host_token', 'h' + rnd(24)) // not this party's token
    fd.set('photo_id', photoId)
    expect(await hostDeletePhoto(fd)).toMatchObject({ ok: false })

    const { data: after } = await sb.from('photos').select('id').eq('id', photoId).maybeSingle()
    expect(after).not.toBeNull() // still there
  })

  it('cannot delete a photo belonging to a DIFFERENT party (IDOR guard)', async () => {
    const { hostDeletePhoto } = await import('@/actions/host')
    const slugA = 'it' + rnd(8)
    const tokenA = 'h' + rnd(24)
    await makePartyAs(slugA, tokenA, 'A')
    const partyB = await makePartyAs('it' + rnd(8), 'h' + rnd(24), 'B')
    const photoB = await makePhoto(partyB, { image_url: 'https://example.com/b.jpg' })

    // Host A presents THEIR valid capability but B's photo id.
    const fd = new FormData()
    fd.set('slug', slugA)
    fd.set('host_token', tokenA)
    fd.set('photo_id', photoB)
    expect(await hostDeletePhoto(fd)).toMatchObject({ ok: false })

    const { data: after } = await sb.from('photos').select('id').eq('id', photoB).maybeSingle()
    expect(after).not.toBeNull() // B's photo survives
  })
})

dbDescribe('hostAddItem / hostSetItemIcon — the icon is scoped to the party', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('stores a picked icon on add, and null when the host left it to the guess', async () => {
    const { hostAddItem } = await import('@/actions/host')
    const slug = 'it' + rnd(8)
    const hostToken = 'h' + rnd(24)
    const partyId = await makePartyAs(slug, hostToken)

    const add = (name: string, icon: string) => {
      const fd = new FormData()
      fd.set('slug', slug)
      fd.set('host_token', hostToken)
      fd.set('name', name)
      fd.set('qty_needed', '2')
      // The add row always posts the hidden field; blank means "guess from the name".
      fd.set('icon', icon)
      return hostAddItem(fd)
    }
    expect(await add('Lager', 'bottle')).toEqual({ ok: true })
    expect(await add('Charcoal', '')).toEqual({ ok: true })

    const { data } = await sb.from('items').select('name, icon').eq('party_id', partyId).order('sort')
    expect(data).toEqual([
      { name: 'Lager', icon: 'bottle' },
      { name: 'Charcoal', icon: null },
    ])

    // The funnel event carries the key actually used, so a null icon records the
    // server-side guess (Charcoal → flame) rather than nothing.
    const { data: events } = await sb
      .from('events')
      .select('props')
      .eq('name', 'item_icon_set')
      .eq('party_id', partyId)
      .order('id')
    expect(events).toEqual([
      { props: { source: 'add', key: 'bottle', matched_guess: true } },
      { props: { source: 'add', key: 'flame', matched_guess: true } },
    ])
  })

  it('pins an icon on an existing item and refuses a key outside the CHECK', async () => {
    const { hostSetItemIcon } = await import('@/actions/host')
    const slug = 'it' + rnd(8)
    const hostToken = 'h' + rnd(24)
    const partyId = await makePartyAs(slug, hostToken)
    const itemId = await makeItem(partyId, 1)

    const pin = (icon: string) => {
      const fd = new FormData()
      fd.set('slug', slug)
      fd.set('host_token', hostToken)
      fd.set('item_id', itemId)
      fd.set('icon', icon)
      return hostSetItemIcon(fd)
    }
    expect(await pin('cake')).toEqual({ ok: true })
    expect(await pin('laser')).toMatchObject({ ok: false })

    const { data } = await sb.from('items').select('icon').eq('id', itemId).maybeSingle()
    expect(data?.icon).toBe('cake')

    // 'item' matches no rule, so pinning 'cake' is recorded as an override.
    const { data: events } = await sb
      .from('events')
      .select('props')
      .eq('name', 'item_icon_set')
      .eq('party_id', partyId)
    expect(events).toEqual([{ props: { source: 'row', key: 'cake', matched_guess: false } }])

    // A blank icon clears back to the guess (formObject maps '' -> undefined).
    const clear = new FormData()
    clear.set('slug', slug)
    clear.set('host_token', hostToken)
    clear.set('item_id', itemId)
    clear.set('icon', '')
    expect(await hostSetItemIcon(clear)).toEqual({ ok: true })
    const { data: cleared } = await sb.from('items').select('icon').eq('id', itemId).maybeSingle()
    expect(cleared?.icon).toBeNull()
  })

  it('cannot pin an icon on an item belonging to a DIFFERENT party (IDOR guard)', async () => {
    const { hostSetItemIcon } = await import('@/actions/host')
    const slugA = 'it' + rnd(8)
    const tokenA = 'h' + rnd(24)
    await makePartyAs(slugA, tokenA, 'A')
    const partyB = await makePartyAs('it' + rnd(8), 'h' + rnd(24), 'B')
    const itemB = await makeItem(partyB, 1)

    // Host A presents THEIR valid capability but B's item id.
    const fd = new FormData()
    fd.set('slug', slugA)
    fd.set('host_token', tokenA)
    fd.set('item_id', itemB)
    fd.set('icon', 'cake')
    expect(await hostSetItemIcon(fd)).toMatchObject({ ok: false })

    const { data } = await sb.from('items').select('icon').eq('id', itemB).maybeSingle()
    expect(data?.icon).toBeNull() // B's item is untouched
  })
})

dbDescribe('hostDeleteParty — cascades children, preserves funnel events', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('deletes the party and all its children, and refuses a wrong token', async () => {
    const { hostDeleteParty } = await import('@/actions/host')
    const slug = 'it' + rnd(8)
    const hostToken = 'h' + rnd(24)
    const partyId = await makePartyAs(slug, hostToken, 'Doomed')

    const itemId = await makeItem(partyId, 3)
    await claim(itemId, partyId, 1)
    await sb.from('songs').insert({ party_id: partyId, title: 'Song', guest_token: 'g' + rnd(8) })
    await sb.from('rsvps').insert({
      party_id: partyId, guest_token: 'g' + rnd(8), guest_name: 'G', status: 'yes', party_size: 1,
    })
    await makePhoto(partyId)
    const { data: option } = await sb
      .from('date_options')
      .insert({ party_id: partyId, starts_at: new Date(Date.now() + 864e5).toISOString() })
      .select('id')
      .single()
    const voted = await sb.from('date_votes').insert({ option_id: option?.id, party_id: partyId, guest_token: 'g' + rnd(8), guest_name: 'G' })
    expect(voted.error).toBeNull()
    await sb.from('events').insert({ name: 'party_created', party_id: partyId, props: {} })
    // Real stored files — a referenced photo, an orphan, and a cover — all public.
    const tiny = Buffer.from('x')
    const stored: [string, string][] = [
      ['party-photos', `${partyId}/p-${rnd(6)}.jpg`],
      ['party-photos', `${partyId}/orphan-${rnd(6)}.jpg`],
      ['party-covers', `${partyId}/cover-${rnd(6)}.jpg`],
    ]
    for (const [bucket, path] of stored) {
      const { error } = await sb.storage.from(bucket).upload(path, tiny, { contentType: 'image/jpeg' })
      if (error) throw new Error(error.message)
    }

    // Wrong token first — must not delete anything.
    const bad = new FormData()
    bad.set('slug', slug)
    bad.set('host_token', 'h' + rnd(24))
    expect(await hostDeleteParty(bad)).toMatchObject({ ok: false })
    const { data: stillThere } = await sb.from('parties').select('id').eq('id', partyId).maybeSingle()
    expect(stillThere).not.toBeNull()

    // Correct token — party and children go.
    const fd = new FormData()
    fd.set('slug', slug)
    fd.set('host_token', hostToken)
    expect(await hostDeleteParty(fd)).toEqual({ ok: true })

    const { data: gone } = await sb.from('parties').select('id').eq('id', partyId).maybeSingle()
    expect(gone).toBeNull()

    for (const table of ['items', 'claims', 'rsvps', 'songs', 'photos', 'date_options', 'date_votes']) {
      const { count } = await sb
        .from(table)
        .select('id', { count: 'exact', head: true })
        .eq('party_id', partyId)
      expect(count ?? 0).toBe(0)
    }

    // Erasure means the files too: both bucket folders are empty, orphans included.
    for (const bucket of ['party-photos', 'party-covers']) {
      const { data } = await sb.storage.from(bucket).list(partyId)
      expect((data ?? []).filter((o) => o.id !== null), bucket).toEqual([])
    }
    for (const [bucket, path] of stored) {
      const url = sb.storage.from(bucket).getPublicUrl(path).data.publicUrl
      expect((await fetch(url)).status, path).not.toBe(200)
    }

    // Funnel history survives by design (events has no FK to parties).
    const { count: eventCount } = await sb
      .from('events')
      .select('id', { count: 'exact', head: true })
      .eq('party_id', partyId)
    expect(eventCount).toBeGreaterThan(0)
  })
})
