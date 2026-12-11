import { describe, it, expect, beforeAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { loadHostView } from '@/lib/host-view'
import type { PartyRow } from '@/lib/types'

// loadHostView is the one composition behind every host dashboard (the web page now,
// the app's host route next), so what it must never carry is pinned here: the host
// link and every guest's tokens. Runs against the real local Supabase; self-skips
// without the secret key.
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

async function seed(fields: Record<string, unknown> = {}) {
  const hostToken = 'secret-host-' + rnd(20)
  const { data: party, error } = await sb
    .from('parties')
    .insert({ guest_slug: 'it' + rnd(8), host_token: hostToken, title: 'View Party', ...fields })
    .select('*')
    .single()
  if (error) throw new Error(error.message)
  const tokens = ['secret-guest-a-' + rnd(), 'secret-guest-b-' + rnd()]
  const { data: item } = await sb.from('items').insert({ party_id: party.id, name: 'Ice', qty_needed: 3, sort: 0 }).select('id').single()
  await sb.from('claims').insert({ party_id: party.id, item_id: item!.id, qty: 1, guest_name: 'Sam', guest_token: tokens[0] })
  await sb.from('rsvps').insert([
    { party_id: party.id, guest_token: tokens[0], guest_name: 'Sam', status: 'yes', party_size: 2 },
    { party_id: party.id, guest_token: tokens[1], guest_name: 'Jo', status: 'yes', party_size: 1 },
  ])
  await sb.from('songs').insert({ party_id: party.id, title: 'Song', guest_token: tokens[1] })
  await sb.from('photos').insert({ party_id: party.id, guest_token: tokens[0], image_url: 'https://example.com/p.jpg' })
  await sb.from('announcements').insert({ party_id: party.id, body: 'Bring a jumper' })
  return { party: party as PartyRow, hostToken, tokens }
}

dbDescribe('loadHostView', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('carries the dashboard and no host link or guest token', async () => {
    const { party, hostToken, tokens } = await seed({ cost_total_pence: 4000 })
    const view = await loadHostView(party, null)
    expect(view).not.toBeNull()

    const json = JSON.stringify(view)
    expect(json).not.toContain(hostToken)
    for (const t of tokens) expect(json).not.toContain(t)
    expect(json).not.toMatch(/host_token|guest_token/)

    expect(view!.slug).toBe(party.guest_slug)
    expect(view!.guestUrl).toMatch(new RegExp(`/p/${party.guest_slug}$`))
    expect(view!.items).toMatchObject([{ name: 'Ice', qty_needed: 3, remaining: 2 }])
    expect(view!.rsvps).toHaveLength(2)
    expect(view!.songs).toHaveLength(1)
    expect(view!.photos).toHaveLength(1)
    expect(view!.announcements).toMatchObject([{ body: 'Bring a jumper', whenLabel: expect.any(String) }])
    // £40 over the 3 going, rounded up to the next 10p.
    expect(view!.costLabel).toBe('£40')
    expect(view!.perPersonLabel).toBe('£13.40')
    expect(view!.account).toEqual({ kind: 'anon' })
    expect(view!.remindNextYear).toBeNull() // undated
    expect(view!.templateKey).toBeNull()
  })

  // The app hides "Remove uploader" on the host's own photos, so each photo says
  // whether a guest added it: a flag, never the token.
  it('marks which photos a guest added', async () => {
    const { party, tokens } = await seed()
    await sb.from('photos').insert({ party_id: party.id, guest_token: null, image_url: 'https://example.com/host.jpg' })
    const view = await loadHostView(party, null)
    const byUrl = Object.fromEntries(view!.photos.map((ph) => [ph.image_url, ph.byGuest]))
    expect(byUrl).toEqual({ 'https://example.com/p.jpg': true, 'https://example.com/host.jpg': false })
    for (const t of tokens) expect(JSON.stringify(view)).not.toContain(t)
  })

  // Two guests called Sam must not merge into one roster row, and the key that keeps
  // them apart must be opaque: a per-party hash, never the token or a piece of it.
  it('keys every guest row by an opaque per-guest guestKey', async () => {
    const { party, tokens } = await seed()
    const otherSam = 'secret-guest-c-' + rnd()
    const { data: item } = await sb.from('items').insert({ party_id: party.id, name: 'Cups', qty_needed: 2, sort: 1 }).select('id').single()
    await sb.from('claims').insert({ party_id: party.id, item_id: item!.id, qty: 1, guest_name: 'Sam', guest_token: otherSam })
    await sb.from('rsvps').insert({ party_id: party.id, guest_token: otherSam, guest_name: 'Sam', status: 'maybe', party_size: 1 })
    await sb.from('songs').insert({ party_id: party.id, title: 'Host pick', guest_token: null, added_by_name: 'Host' })

    const view = (await loadHostView(party, null))!
    const HEX16 = /^[0-9a-f]{16}$/
    const sams = view.rsvps.filter((r) => r.guest_name === 'Sam')
    expect(sams).toHaveLength(2)
    for (const r of view.rsvps) expect(r.guestKey).toMatch(HEX16)
    expect(sams[0].guestKey).not.toBe(sams[1].guestKey)

    const claimsByItem = Object.fromEntries(view.items.map((i) => [i.name, i.claims]))
    const iceClaim = claimsByItem.Ice[0]
    const cupsClaim = claimsByItem.Cups[0]
    const samA = view.rsvps.find((r) => r.guestKey === iceClaim.guestKey)!
    const samC = view.rsvps.find((r) => r.guestKey === cupsClaim.guestKey)!
    expect(samA.status).toBe('yes') // tokens[0]: Ice claim + yes RSVP
    expect(samC.status).toBe('maybe') // otherSam: Cups claim + maybe RSVP

    const jo = view.rsvps.find((r) => r.guest_name === 'Jo')!
    expect(view.songs.find((s) => s.title === 'Song')!.guestKey).toBe(jo.guestKey)
    expect(view.songs.find((s) => s.title === 'Host pick')!.guestKey).toBeNull()

    const json = JSON.stringify(view)
    for (const t of [...tokens, otherSam]) {
      expect(json).not.toContain(t)
      for (const r of view.rsvps) expect(t.startsWith(r.guestKey)).toBe(false)
    }
    expect(json).not.toMatch(/host_token|guest_token/)
  })

  // "Have we got enough?": the card's proposal is computed on the server for the
  // dashboard's going count (Sam +1 and Jo = 3), with its labels, sized up to the
  // rough headcount while that is larger; no card when the list already matches.
  it('carries the enough proposal for who is coming, and each item its rule', async () => {
    const { party, tokens } = await seed()
    await sb.from('items').insert([
      { party_id: party.id, name: 'Burgers', qty_needed: 1, per_guests: 1, sort: 1 },
      { party_id: party.id, name: 'Ice bags', qty_needed: 1, per_guests: 10, sort: 2 },
    ])
    const view = (await loadHostView({ ...party, headcount_est: null }, null))!
    expect(view.items.map((i) => [i.name, i.perGuests])).toEqual([
      ['Ice', null],
      ['Burgers', 1],
      ['Ice bags', 10],
    ])
    expect(view.enough).toMatchObject({
      headcount: 3,
      sizedFor: 3,
      headcountLabel: '3 coming',
      changes: [{ name: 'Burgers', from: 1, to: 3, label: 'Burgers 1 → 3', itemId: expect.any(String) }],
      summary: '3 coming. Burgers 1 → 3',
    })
    expect(JSON.stringify(view)).not.toMatch(new RegExp(tokens.join('|')))

    // A rough headcount above the going count: sized to it.
    expect((await loadHostView({ ...party, headcount_est: 8 }, null))!.enough).toMatchObject({
      headcount: 3,
      sizedFor: 8,
      summary: '3 coming, about 8 expected. Burgers 1 → 8',
    })

    await sb.from('items').update({ qty_needed: 3 }).eq('party_id', party.id).eq('name', 'Burgers')
    expect((await loadHostView({ ...party, headcount_est: null }, null))!.enough).toBeNull()
  })

  it("offers the owner the remind switch, and anyone else a pointer", async () => {
    const { data: host } = await sb.from('hosts').insert({ email: `host-${rnd()}@example.com` }).select('id, email').single()
    const startsAt = new Date(Date.now() + 7 * 864e5).toISOString()
    const { party } = await seed({ owner_id: host!.id, starts_at: startsAt })
    expect((await loadHostView(party, { id: host!.id, email: host!.email }))!.remindNextYear).toEqual({
      canSet: true,
      on: false,
    })
    expect((await loadHostView(party, null))!.remindNextYear).toEqual({ canSet: false, saved: true })
  })

  // "Your turn next": the old party's switch and its next party, the new party's
  // link back, all without a token.
  it('carries the pass-on switch, the next party, and what a party continues', async () => {
    const over = new Date(Date.now() - 48 * 3600e3).toISOString()
    const { party: old, hostToken: oldToken } = await seed({ starts_at: over, pass_on_at: new Date().toISOString() })
    const { party: next, hostToken: nextToken } = await seed({
      title: 'Next one',
      host_name: 'Sam',
      continues_party_id: old.id,
      show_on_previous: true,
    })

    const oldView = (await loadHostView(old, null))!
    expect(oldView.passOn).toMatchObject({ on: true, canSet: true, sinceLabel: expect.any(String) })
    expect(oldView.nextParty).toMatchObject({ title: 'Next one', hostName: 'Sam', slug: next.guest_slug })
    expect(oldView.continues).toBeNull()
    expect(JSON.stringify(oldView)).not.toContain(nextToken)

    const nextView = (await loadHostView(next, null))!
    expect(nextView.passOn).toEqual({ on: false, sinceLabel: null, canSet: false })
    expect(nextView.continues).toEqual({ title: 'View Party', slug: old.guest_slug, showOnPrevious: true })
    expect(nextView.nextParty).toBeNull()
    expect(JSON.stringify(nextView)).not.toContain(oldToken)
  })
})
