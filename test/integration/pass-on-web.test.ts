import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// "Your turn next" on the web pages, against the real local Supabase (self-skips
// without the secret key): what /create offers a visitor arriving from a party
// (createPrefill), and the old party's guest data the recap reads. The server
// decides whether a pickup is honoured (pass-on.test.ts); these pin what the pages
// promise before that.

const h = vi.hoisted(() => {
  const demoSlug = 'itdemo' + Math.random().toString(36).slice(2, 10)
  process.env.NEXT_PUBLIC_DEMO_SLUG = demoSlug
  return { demoSlug, jar: new Map<string, string>(), ip: '198.51.100.201' }
})

vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))

import { createPrefill, loadGuestData } from '@/lib/parties'
import { newGuestToken } from '@/lib/tokens'
import { RECAP_GRACE_HOURS } from '@/lib/datetime'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

const OVER = () => new Date(Date.now() - (RECAP_GRACE_HOURS + 2) * 3600e3).toISOString()
const SOON = () => new Date(Date.now() + 48 * 3600e3).toISOString()
const BEFORE_PARTY = () => new Date(Date.now() - (RECAP_GRACE_HOURS + 26) * 3600e3).toISOString()

interface Party {
  id: string
  slug: string
  hostToken: string
}

async function makeParty(
  opts: { slug?: string; startsAt?: string | null; passedOn?: boolean; fields?: Record<string, unknown> } = {},
): Promise<Party> {
  const slug = opts.slug ?? 'it' + rnd(8)
  const hostToken = 'h' + rnd(24)
  const { data, error } = await sb
    .from('parties')
    .insert({
      guest_slug: slug,
      host_token: hostToken,
      title: 'Lily’s 7th',
      template_key: 'birthday',
      location_text: '12 Acacia Avenue',
      host_name: 'Jo',
      vibe: 'Fancy dress',
      starts_at: opts.startsAt === undefined ? OVER() : opts.startsAt,
      pass_on_at: opts.passedOn === false ? null : new Date().toISOString(),
      ...opts.fields,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, slug, hostToken }
}

// The visitor's guest cookie for `p`, with a reply sent before the party (any reply).
async function asGuest(p: Party, { replied = true } = {}) {
  const token = newGuestToken()
  h.jar.set(`yp_g_${p.slug}`, token)
  if (replied) {
    const r = await sb
      .from('rsvps')
      .insert({ party_id: p.id, guest_token: token, guest_name: 'Sam', status: 'no', party_size: 1, created_at: BEFORE_PARTY() })
    if (r.error) throw new Error(r.error.message)
  }
}

dbDescribe('Your turn next: what /create offers (createPrefill)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  beforeEach(() => h.jar.clear())

  it('offers a guest who replied the pickup: the old title and kind, never the place', async () => {
    const p = await makeParty()
    await asGuest(p)
    const r = await createPrefill(p.slug, 'pass_on', null)
    expect(r.via).toBe('pass_on')
    expect(r.passOn).toEqual({ originTitle: 'Lily’s 7th' })
    expect(r.defaults).toMatchObject({ title: 'Lily’s 7th', template_key: 'birthday', vibe: 'Fancy dress' })
    expect(r.defaults?.location_text).toBeUndefined()
    expect(JSON.stringify(r)).not.toContain('Acacia')
  })

  it('an ordinary remix (no via) keeps the stranger rule: no title, no place', async () => {
    const p = await makeParty()
    await asGuest(p)
    const r = await createPrefill(p.slug, undefined, null)
    expect(r.via).toBeUndefined()
    expect(r.passOn).toBeNull()
    expect(r.defaults?.title).toBeUndefined()
    expect(r.defaults?.location_text).toBeUndefined()
    expect(r.defaults?.template_key).toBe('birthday')
  })

  it('a stranger with only the link is offered an ordinary remix, not the pickup', async () => {
    const p = await makeParty()
    const r = await createPrefill(p.slug, 'pass_on', null)
    expect(r.via).toBeUndefined()
    expect(r.passOn).toBeNull()
    expect(r.defaults?.title).toBeUndefined()
  })

  it('a guest who never replied is not offered the pickup', async () => {
    const p = await makeParty()
    await asGuest(p, { replied: false })
    expect((await createPrefill(p.slug, 'pass_on', null)).passOn).toBeNull()
  })

  it('is not offered before the party is over, nor when the host has not passed it on', async () => {
    const early = await makeParty({ startsAt: SOON() })
    await asGuest(early)
    expect((await createPrefill(early.slug, 'pass_on', null)).passOn).toBeNull()
    const off = await makeParty({ passedOn: false })
    await asGuest(off)
    expect((await createPrefill(off.slug, 'pass_on', null)).passOn).toBeNull()
  })

  it('is never offered from the demo party', async () => {
    const demo = await makeParty({ slug: h.demoSlug })
    try {
      await asGuest(demo)
      expect((await createPrefill(demo.slug, 'pass_on', null)).passOn).toBeNull()
    } finally {
      await sb.from('parties').delete().eq('id', demo.id)
    }
  })

  // The host also holds a guest cookie with a reply from before the party (common
  // after testing their own guest page), so only the origin-host rule keeps the
  // pickup off.
  it("the origin's own host gets Host this again's prefill, place included, not the pickup", async () => {
    const p = await makeParty()
    await asGuest(p)
    h.jar.set(`yp_host_${p.id}`, p.hostToken)
    const r = await createPrefill(p.slug, 'pass_on', null)
    expect(r.passOn).toBeNull()
    expect(r.via).toBeUndefined()
    expect(r.defaults).toMatchObject({ title: 'Lily’s 7th', location_text: '12 Acacia Avenue' })
  })

  it("the origin's signed-in owner (no host cookie) is not offered the pickup either", async () => {
    const host = await sb.from('hosts').insert({ email: `pow-${rnd()}@example.com` }).select('id, email').single()
    if (host.error) throw new Error(host.error.message)
    const p = await makeParty({ fields: { owner_id: host.data.id } })
    await asGuest(p)
    const r = await createPrefill(p.slug, 'pass_on', { id: host.data.id as string, email: host.data.email as string })
    expect(r.passOn).toBeNull()
    expect(r.via).toBeUndefined()
    expect(r.defaults).toMatchObject({ title: 'Lily’s 7th', location_text: '12 Acacia Avenue' })
  })

  it('keeps via=host_again as before, and ignores any other via', async () => {
    const p = await makeParty()
    expect((await createPrefill(p.slug, 'host_again', null)).via).toBe('host_again')
    expect((await createPrefill(p.slug, 'anything', null)).via).toBeUndefined()
  })

  it('names the bring list a remix starts with (item names only), and none without items', async () => {
    const empty = await makeParty()
    expect((await createPrefill(empty.slug, undefined, null)).startingList).toBeNull()
    const p = await makeParty()
    const items = ['Cake', 'Candles', 'Cups', 'Drinks', 'Balloons'].map((name, sort) => ({ party_id: p.id, name, qty_needed: 2, sort }))
    const ins = await sb.from('items').insert(items)
    if (ins.error) throw new Error(ins.error.message)
    const r = await createPrefill(p.slug, undefined, null)
    expect(r.startingList).toEqual({ originTitle: 'Lily’s 7th', names: ['Cake', 'Candles', 'Cups'], more: 2 })
    // A stranger's remix carries the kind, not that party's crowd.
    expect(r.defaults).toMatchObject({ template_key: 'birthday', vibe: null, headcount_est: null })
  })

  it('an unknown or absent origin prefills nothing', async () => {
    expect(await createPrefill('itnope' + rnd(6), 'pass_on', null)).toEqual({ defaults: undefined, via: undefined, passOn: null, startingList: null })
    expect(await createPrefill(undefined, undefined, null)).toEqual({ defaults: undefined, via: undefined, passOn: null, startingList: null })
  })
})

dbDescribe('Your turn next: the old party’s recap data', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('a shown next party reaches the old page without its place or host token', async () => {
    const p = await makeParty()
    const next = await makeParty({
      passedOn: false,
      startsAt: SOON(),
      fields: { title: 'Lily’s 8th', host_name: 'Sam', location_text: '9 Elm Row', continues_party_id: p.id, show_on_previous: true },
    })
    const data = (await loadGuestData(p.slug, null))!.data
    expect(data.nextParty).toEqual({ title: 'Lily’s 8th', hostName: 'Sam', slug: next.slug, startsAt: expect.any(String), timeZone: null })
    const payload = JSON.stringify(data)
    expect(payload).not.toContain('9 Elm Row')
    expect(payload).not.toContain(next.hostToken)
  })

  it('a next party whose host left the box unticked is not on the old page', async () => {
    const p = await makeParty()
    await makeParty({ passedOn: false, fields: { continues_party_id: p.id, show_on_previous: false } })
    expect((await loadGuestData(p.slug, null))!.data.nextParty).toBeNull()
  })
})
