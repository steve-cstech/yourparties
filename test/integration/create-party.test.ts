import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Characterisation tests for the createParty server action: what it stores, which
// events it logs and when it credits a conversion. They pin the behaviour that the
// shared insertParty core (src/lib/create-party.ts) must keep for the form, and run
// against the real local Supabase; they self-skip without the secret key.
//
// The action reads cookies and ends in redirect(), both of which need a Next request
// scope. Those two modules are replaced with a per-test cookie jar and a redirect that
// throws its URL — the input and output of the action, nothing it decides.

const h = vi.hoisted(() => {
  // Our own demo slug, so the demo exclusion is testable without the seeded demo party.
  // Set before any module reads NEXT_PUBLIC_DEMO_SLUG (src/lib/demo.ts, at load).
  const demoSlug = 'itdemo' + Math.random().toString(36).slice(2, 10)
  process.env.NEXT_PUBLIC_DEMO_SLUG = demoSlug
  class Redirect extends Error {
    constructor(public url: string) {
      super('redirect ' + url)
    }
  }
  return { demoSlug, jar: new Map<string, string>(), Redirect }
})

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new h.Redirect(url)
  },
}))

vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))

import { createParty } from '@/actions/create-party'
import { createSession } from '@/lib/host-auth'
import { newGuestToken } from '@/lib/tokens'
import { seedItemsFor } from '@/lib/templates'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

function form(fields: Record<string, string>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}

// Run the action and return the URL it redirected to.
async function run(fields: Record<string, string>): Promise<string> {
  try {
    await createParty(form(fields))
  } catch (e) {
    if (e instanceof h.Redirect) return e.url
    throw e
  }
  throw new Error('createParty returned without redirecting')
}

// Create through the action and load what it wrote.
async function create(fields: Record<string, string>) {
  const url = await run(fields)
  const m = url.match(/^\/created\/(.+)$/)
  if (!m) throw new Error('unexpected redirect: ' + url)
  const { data: party, error } = await sb.from('parties').select('*').eq('host_token', m[1]).single()
  if (error) throw new Error(error.message)
  const [items, songs, events] = await Promise.all([
    sb.from('items').select('name, qty_needed, sort, icon').eq('party_id', party.id).order('sort'),
    sb.from('songs').select('title, artist, added_by_name, guest_token').eq('party_id', party.id),
    sb.from('events').select('name, guest_token, origin_party_id, props').eq('party_id', party.id),
  ])
  const event = (name: string) => (events.data ?? []).filter((e) => e.name === name)
  return { party, hostToken: m[1], items: items.data ?? [], songs: songs.data ?? [], event }
}

async function makeHost() {
  const { data, error } = await sb
    .from('hosts')
    .insert({ email: `cp-${rnd()}@example.com` })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return data.id as string
}

async function makeOrigin(opts: { slug?: string; ownerId?: string | null; template?: string; itemCount?: number } = {}) {
  const slug = opts.slug ?? 'it' + rnd(8)
  const hostToken = 'h' + rnd(24)
  const { data, error } = await sb
    .from('parties')
    .insert({
      guest_slug: slug,
      host_token: hostToken,
      title: 'Origin party',
      template_key: opts.template ?? 'bbq',
      owner_id: opts.ownerId ?? null,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  const id = data.id as string
  const rows =
    opts.itemCount !== undefined
      ? Array.from({ length: opts.itemCount }, (_, i) => ({ party_id: id, name: `Item ${i}`, qty_needed: 1, sort: i }))
      : [
          { party_id: id, name: 'Halloumi', qty_needed: 3, sort: 4, icon: 'leaf' },
          { party_id: id, name: 'Charcoal', qty_needed: 1, sort: 9, icon: null },
        ]
  const items = await sb.from('items').insert(rows)
  if (items.error) throw new Error(items.error.message)
  return { id, slug, hostToken }
}

const BASE = { title: 'Saturday BBQ', template_key: 'bbq' }

dbDescribe('createParty (characterisation)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  beforeEach(() => h.jar.clear())

  it('refuses invalid input before doing anything', async () => {
    expect(await run({ template_key: 'bbq' })).toBe('/create?error=invalid')
  })

  // An error must land the guest back on the remix they came from, not a blank
  // /create: the remix pre-fill and the attribution both ride on `from` (and `via`).
  it('keeps from and via on an error redirect, when they are well-formed', async () => {
    const origin = await makeOrigin()
    expect(await run({ template_key: 'bbq', from: origin.slug, via: 'host_again' })).toBe(
      `/create?error=invalid&from=${origin.slug}&via=host_again`,
    )
    expect(await run({ template_key: 'bbq', from: origin.slug, via: 'something-else' })).toBe(`/create?error=invalid&from=${origin.slug}`)
    expect(await run({ template_key: 'bbq', from: 'not a slug!' })).toBe('/create?error=invalid')
  })

  it('creates an unowned party seeded from the template, sets the host cookie and logs party_created', async () => {
    // host_name: the form's optional "Your name" (it puts "Hosted by …" on the invite).
    const r = await create({ ...BASE, starts_at: '2026-07-04T22:30', location_text: 'The park', host_name: 'Maya' })

    expect(r.party).toMatchObject({
      title: 'Saturday BBQ',
      host_name: 'Maya',
      template_key: 'bbq',
      owner_id: null,
      location_text: 'The park',
      origin_party_id: null,
      origin_guest_token: null,
      // Naive wall-clock read as UK time (BST in July).
      starts_at: '2026-07-04T21:30:00+00:00',
    })
    expect(r.items).toEqual(seedItemsFor('bbq').map((s) => ({ ...s, icon: null })))
    expect(r.songs).toEqual([])
    expect(h.jar.get(`yp_host_${r.party.id}`)).toBe(r.hostToken)

    expect(r.event('party_created')).toEqual([
      {
        name: 'party_created',
        guest_token: null,
        origin_party_id: null,
        props: {
          template_key: 'bbq',
          is_origin_conversion: false,
          remixed_from_origin: false,
          from_demo: false,
          remix_of: null,
          own_remix: false,
          via: null,
          signed_in: false,
        },
      },
    ])
    expect(r.event('guest_to_host_converted')).toEqual([])
  })

  // Where the host came from (host-source.ts): logged when present, like time_zone, so
  // a party with none keeps its props as before; junk is dropped, never a refusal.
  it('logs where the host came from on party_created, and drops a malformed one', async () => {
    const r = await create({ ...BASE, ref: 'google.com' })
    expect(r.event('party_created')[0].props).toMatchObject({ ref: 'google.com' })
    const junk = await create({ ...BASE, ref: '<script>' })
    expect(junk.event('party_created')[0].props).not.toHaveProperty('ref')
  })

  it('keeps where the host came from on an error redirect', async () => {
    expect(await run({ template_key: 'bbq', ref: 'Instagram' })).toBe('/create?error=invalid&ref=instagram')
    expect(await run({ template_key: 'bbq', ref: '<x>' })).toBe('/create?error=invalid')
  })

  it('reads the typed time in the posted time zone and saves it, logging it on party_created', async () => {
    const r = await create({ ...BASE, starts_at: '2026-07-04T19:00', time_zone: 'America/New_York' })
    expect(r.party.time_zone).toBe('America/New_York')
    expect(new Date(r.party.starts_at).toISOString()).toBe('2026-07-04T23:00:00.000Z') // 19:00 EDT
    expect(r.event('party_created')[0].props).toMatchObject({ time_zone: 'America/New_York' })
  })

  it('reads a time with no zone, or a zone that is not real, as UK time and never refuses the party', async () => {
    const none = await create({ ...BASE, starts_at: '2026-07-04T22:30' })
    expect(none.party.time_zone).toBeNull()
    const bad = await create({ ...BASE, starts_at: '2026-07-04T22:30', time_zone: 'Mars/Olympus' })
    expect(bad.party.time_zone).toBeNull()
    expect(new Date(bad.party.starts_at).toISOString()).toBe('2026-07-04T21:30:00.000Z')
    expect(bad.event('party_created')[0].props).not.toHaveProperty('time_zone')
  })

  it('reads the dates to vote on in the posted zone', async () => {
    const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)
    const r = await create({
      ...BASE,
      time_zone: 'Asia/Kolkata',
      date_options: `${day(5)}T19:00,${day(9)}T19:00`,
    })
    const { data } = await sb.from('date_options').select('starts_at').eq('party_id', r.party.id).order('starts_at')
    expect((data ?? []).map((o) => new Date(o.starts_at).toISOString())).toEqual([
      `${day(5)}T13:30:00.000Z`,
      `${day(9)}T13:30:00.000Z`,
    ])
    expect(r.party.starts_at).toBeNull()
  })

  it('owns the party at birth when the creator is signed in', async () => {
    const hostId = await makeHost()
    h.jar.set('yp_session', await createSession(hostId))
    const r = await create(BASE)
    expect(r.party.owner_id).toBe(hostId)
    expect(r.event('party_created')[0].props.signed_in).toBe(true)
  })

  it("credits a stranger's remix and copies the origin's list (names, quantities, icons) when the template matches", async () => {
    const origin = await makeOrigin()
    const guestToken = newGuestToken()
    await sb.from('events').insert({
      name: 'guest_viewed',
      party_id: origin.id,
      guest_token: guestToken,
      created_at: new Date(Date.now() - 120_000).toISOString(),
    })
    h.jar.set(`yp_g_${origin.slug}`, guestToken)

    const r = await create({ ...BASE, title: 'My own BBQ', from: origin.slug })

    expect(r.party.title).toBe('My own BBQ') // the remixer's title, never the origin's
    expect(r.party.origin_party_id).toBe(origin.id)
    expect(r.party.origin_guest_token).toBe(guestToken)
    expect(r.items).toEqual([
      { name: 'Halloumi', qty_needed: 3, sort: 0, icon: 'leaf' },
      { name: 'Charcoal', qty_needed: 1, sort: 1, icon: null },
    ])
    const created = r.event('party_created')[0]
    expect(created.origin_party_id).toBe(origin.id)
    expect(created.props).toMatchObject({
      is_origin_conversion: true,
      remixed_from_origin: true,
      from_demo: false,
      remix_of: origin.id,
      own_remix: false,
      via: null,
    })
    const [conv] = r.event('guest_to_host_converted')
    expect(conv).toMatchObject({ guest_token: guestToken, origin_party_id: origin.id })
    expect(conv.props.origin_guest_token).toBe(guestToken)
    expect(conv.props.seconds_from_first_view).toBeGreaterThanOrEqual(119)
  })

  it("seeds the chosen template, not the origin's list, when the remixer changes template", async () => {
    const origin = await makeOrigin()
    const r = await create({ ...BASE, template_key: 'games_night', from: origin.slug })
    expect(r.items).toEqual(seedItemsFor('games_night').map((s) => ({ ...s, icon: null })))
    expect(r.party.origin_party_id).toBe(origin.id) // still credited
  })

  it('credits a remix without a guest cookie, with no token and no timing', async () => {
    const origin = await makeOrigin()
    const r = await create({ ...BASE, from: origin.slug })
    expect(r.party.origin_party_id).toBe(origin.id)
    expect(r.party.origin_guest_token).toBeNull()
    const [conv] = r.event('guest_to_host_converted')
    expect(conv).toMatchObject({ guest_token: null, origin_party_id: origin.id })
    expect(conv.props).toEqual({ origin_guest_token: null, seconds_from_first_view: null })
  })

  it('ignores an unknown from slug', async () => {
    const r = await create({ ...BASE, from: 'nosuch' + rnd(6) })
    expect(r.party.origin_party_id).toBeNull()
    expect(r.event('party_created')[0].props).toMatchObject({ remix_of: null, remixed_from_origin: false })
  })

  it('copies the demo but never credits it', async () => {
    const demo = await makeOrigin({ slug: h.demoSlug })
    h.jar.set(`yp_g_${demo.slug}`, newGuestToken())
    const r = await create({ ...BASE, from: demo.slug })
    expect(r.party.origin_party_id).toBeNull()
    expect(r.items.map((i) => i.name)).toEqual(['Halloumi', 'Charcoal'])
    expect(r.event('party_created')[0].props).toMatchObject({
      is_origin_conversion: false,
      remixed_from_origin: false,
      from_demo: true,
      remix_of: demo.id,
      own_remix: false,
    })
    expect(r.event('guest_to_host_converted')).toEqual([])
  })

  it("doesn't credit the origin's own host, by a valid host cookie", async () => {
    const origin = await makeOrigin()
    h.jar.set(`yp_host_${origin.id}`, origin.hostToken)
    h.jar.set(`yp_g_${origin.slug}`, newGuestToken())
    const r = await create({ ...BASE, from: origin.slug })
    expect(r.party.origin_party_id).toBeNull()
    expect(r.party.origin_guest_token).toBeNull()
    expect(r.event('party_created')[0].props).toMatchObject({
      is_origin_conversion: false,
      remixed_from_origin: true,
      remix_of: origin.id,
      own_remix: true,
    })
    expect(r.event('guest_to_host_converted')).toEqual([])
  })

  // A host cookie is a claim, not proof: its value must be the origin's host token.
  it('credits a guest whose host cookie is forged', async () => {
    const origin = await makeOrigin()
    h.jar.set(`yp_host_${origin.id}`, 'h' + rnd(24))
    h.jar.set(`yp_g_${origin.slug}`, newGuestToken())
    const r = await create({ ...BASE, from: origin.slug })
    expect(r.party.origin_party_id).toBe(origin.id)
    expect(r.event('party_created')[0].props).toMatchObject({ is_origin_conversion: true, own_remix: false })
    expect(r.event('guest_to_host_converted')).toHaveLength(1)
  })

  it('copies every item of a big origin, up to the party cap', async () => {
    const origin = await makeOrigin({ itemCount: 80 })
    const r = await create({ ...BASE, from: origin.slug })
    expect(r.items).toHaveLength(80)
  })

  it("doesn't credit the origin's owner, by session, and owns the new party", async () => {
    const hostId = await makeHost()
    const origin = await makeOrigin({ ownerId: hostId })
    h.jar.set('yp_session', await createSession(hostId))
    const r = await create({ ...BASE, from: origin.slug })
    expect(r.party.origin_party_id).toBeNull()
    expect(r.party.owner_id).toBe(hostId)
    expect(r.event('party_created')[0].props).toMatchObject({
      is_origin_conversion: false,
      remix_of: origin.id,
      own_remix: true,
      signed_in: true,
    })
  })

  it('withholds credit for a host-again click, even with no cookie or session', async () => {
    const origin = await makeOrigin()
    h.jar.set(`yp_g_${origin.slug}`, newGuestToken())
    const r = await create({ ...BASE, from: origin.slug, via: 'host_again' })
    expect(r.party.origin_party_id).toBeNull()
    expect(r.party.origin_guest_token).toBeNull()
    expect(r.event('party_created')[0].props).toMatchObject({
      is_origin_conversion: false,
      remix_of: origin.id,
      own_remix: false,
      via: 'host_again',
    })
    expect(r.event('guest_to_host_converted')).toEqual([])
  })
})
