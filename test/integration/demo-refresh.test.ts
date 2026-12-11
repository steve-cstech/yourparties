import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// The route reads the configured demo slug from '@/lib/demo'. Point it at a party
// this file makes, never the developer's own seeded example.
const demo = vi.hoisted(() => ({ DEMO_SLUG: null as string | null }))
vi.mock('@/lib/demo', () => ({
  get DEMO_SLUG() {
    return demo.DEMO_SLUG
  },
  isDemoSlug: (s: string) => demo.DEMO_SLUG !== null && s === demo.DEMO_SLUG,
}))

import { refreshDemoParty } from '@/lib/demo-refresh'
import { DEMO_RSVPS, DEMO_SETS, DEMO_SONGS, demoOccasion, nextDemoStart } from '@/lib/demo-seed'
import { GET } from '@/app/api/cron/demo/route'
import vercelConfig from '../../vercel.json'

// Runs against the real local Supabase; self-skips without the secret key.
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)
const NOW = new Date('2026-11-22T09:30:00Z')

let sb: SupabaseClient
const made: string[] = []

beforeAll(() => {
  if (SECRET) sb = createClient(URL, SECRET, { auth: { persistSession: false } })
})

afterAll(async () => {
  if (SECRET && made.length) await sb.from('parties').delete().in('id', made)
})

// A demo party a few weeks after it happened, with what visitors and its host left
// on it: a stranger's reply, claim, song and photo, an extra item, an edited title.
async function makeLivedInParty(): Promise<{ id: string; slug: string }> {
  const slug = 'demo' + rnd(8)
  const { data, error } = await sb
    .from('parties')
    .insert({
      guest_slug: slug,
      host_token: 'h' + rnd(24),
      title: 'Edited by someone',
      starts_at: '2026-10-21T18:00:00Z',
      location_text: 'Somewhere else',
      cover_image_url: 'https://example.com/cover.jpg',
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  const id = data.id as string
  made.push(id)
  const { data: item } = await sb
    .from('items')
    .insert({ party_id: id, name: 'Mystery box', qty_needed: 2, sort: 0 })
    .select('id')
    .single()
  await sb.from('claims').insert({ party_id: id, item_id: item!.id, guest_token: 'a'.repeat(32), guest_name: 'Stranger', qty: 1 })
  await sb.from('rsvps').insert({ party_id: id, guest_token: 'a'.repeat(32), guest_name: 'Stranger', status: 'yes', party_size: 1 })
  await sb.from('songs').insert({ party_id: id, title: 'Spam song', artist: 'Nobody', guest_token: 'a'.repeat(32) })
  await sb.from('photos').insert({ party_id: id, guest_token: 'a'.repeat(32), image_url: 'https://example.com/p.jpg' })
  return { id, slug }
}

async function snapshot(id: string) {
  const [party, items, claims, rsvps, songs, photos] = await Promise.all([
    sb.from('parties').select('title, starts_at, location_text, vibe, headcount_est, template_key, cover_image_url').eq('id', id).single(),
    sb.from('items').select('name, qty_needed').eq('party_id', id).order('sort'),
    sb.from('claims').select('guest_name, qty, items(name)').eq('party_id', id),
    sb.from('rsvps').select('guest_name, status, party_size').eq('party_id', id),
    sb.from('songs').select('title, artist').eq('party_id', id),
    sb.from('photos').select('id').eq('party_id', id),
  ])
  return {
    party: party.data!,
    items: items.data!,
    claims: claims.data!.map((c) => `${c.guest_name}:${(c.items as unknown as { name: string }).name}:${c.qty}`).sort(),
    rsvps: rsvps.data!.map((r) => `${r.guest_name}:${r.status}:${r.party_size}`).sort(),
    songs: songs.data!.map((s) => s.title).sort(),
    photos: photos.data!.length,
  }
}

// The set for the date the reset moves the party to (a Christmas do, from NOW).
const SET = DEMO_SETS[demoOccasion(nextDemoStart(NOW))]
const SEEDED = {
  items: SET.items.map(({ name, qty_needed }) => ({ name, qty_needed })),
  claims: SET.claims.map((c) => `${c.guest_name}:${c.item}:${c.qty}`).sort(),
  rsvps: DEMO_RSVPS.map((r) => `${r.guest_name}:${r.status}:${r.party_size}`).sort(),
  songs: DEMO_SONGS.map((s) => s.title).sort(),
}

dbDescribe('refreshDemoParty', () => {
  it("moves the date ahead and puts back the starting set, clearing visitors' rows", async () => {
    const { id, slug } = await makeLivedInParty()

    const result = await refreshDemoParty(slug, NOW)

    expect(result).toEqual({ status: 'reset', startsAt: nextDemoStart(NOW).toISOString() })
    const s = await snapshot(id)
    expect(new Date(s.party.starts_at as string).toISOString()).toBe(nextDemoStart(NOW).toISOString())
    expect(s.party).toMatchObject(SET.party)
    // The cover is the founder's choice; the reset leaves it alone.
    expect(s.party.cover_image_url).toBe('https://example.com/cover.jpg')
    expect(s.items).toEqual(SEEDED.items)
    expect(s.claims).toEqual(SEEDED.claims)
    expect(s.rsvps).toEqual(SEEDED.rsvps)
    expect(s.songs).toEqual(SEEDED.songs)
    expect(s.photos).toBe(0)
  })

  it('is safe to run again: the second run leaves the same page, with nothing doubled', async () => {
    const { id, slug } = await makeLivedInParty()
    await refreshDemoParty(slug, NOW)
    const first = await snapshot(id)

    await refreshDemoParty(slug, NOW)

    expect(await snapshot(id)).toEqual(first)
  })

  it("touches no other party's rows", async () => {
    const { slug } = await makeLivedInParty()
    const other = await makeLivedInParty()
    const before = await snapshot(other.id)

    await refreshDemoParty(slug, NOW)

    expect(await snapshot(other.id)).toEqual(before)
  })

  it('does nothing for a slug with no party (a taken-down demo stays down)', async () => {
    const slug = 'gone' + rnd(8)
    expect(await refreshDemoParty(slug, NOW)).toEqual({ status: 'missing' })
    const { data } = await sb.from('parties').select('id').eq('guest_slug', slug)
    expect(data).toEqual([])
  })
})

dbDescribe('GET /api/cron/demo', () => {
  const secret = process.env.CRON_SECRET
  afterEach(() => {
    if (secret === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = secret
    demo.DEMO_SLUG = null
  })
  const call = (auth?: string) =>
    GET(new Request('http://localhost/api/cron/demo', auth ? { headers: { authorization: auth } } : undefined))

  it('is a daily cron in vercel.json', () => {
    expect(vercelConfig.crons.some((c) => c.path === '/api/cron/demo')).toBe(true)
  })

  it('refuses a caller without the cron secret', async () => {
    process.env.CRON_SECRET = 'test-secret-' + rnd()
    const res = await call('Bearer wrong')
    expect(res.status).toBe(401)
    expect((await call()).status).toBe(401)
  })

  it('resets the configured demo party', async () => {
    process.env.CRON_SECRET = 'test-secret-' + rnd()
    const { id, slug } = await makeLivedInParty()
    demo.DEMO_SLUG = slug

    const res = await call(`Bearer ${process.env.CRON_SECRET}`)

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ status: 'reset' })
    expect((await snapshot(id)).rsvps).toEqual(SEEDED.rsvps)
  })

  it('answers without writing anything when no demo is configured', async () => {
    process.env.CRON_SECRET = 'test-secret-' + rnd()
    const res = await call(`Bearer ${process.env.CRON_SECRET}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'unconfigured' })
  })

  it('reports a configured demo that no longer exists, and recreates nothing', async () => {
    process.env.CRON_SECRET = 'test-secret-' + rnd()
    demo.DEMO_SLUG = 'gone' + rnd(8)
    const res = await call(`Bearer ${process.env.CRON_SECRET}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'missing' })
  })
})
