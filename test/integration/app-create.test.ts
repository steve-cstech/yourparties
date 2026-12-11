import { describe, it, expect, vi, afterEach } from 'vitest'

// POST /api/app/v1/parties against the real local Supabase. next/headers is replaced
// only to give each test its own client IP, so the per-IP caps are exercised one test
// at a time.
const h = vi.hoisted(() => ({ ip: '203.0.113.1' }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-forwarded-for': h.ip }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }),
}))

import { POST as create } from '@/app/api/app/v1/parties/route'
import { createSession } from '@/lib/host-auth'
import { rateLimit } from '@/lib/rate-limit'
import { seedItemsFor } from '@/lib/templates'
import { CREATE_CAPTCHA_SOFT_LIMIT, CREATE_PER_IP_HOUR, CREATE_RATE_WINDOW_MS } from '@/lib/turnstile'
import { STARTS_AT_FORMATS } from '@/lib/validation'
import { bearer, ctx, dbDescribe, eventsOf, itemsOf, newHost, newParty, partyBySlug, request, rnd, sb } from './app-helpers'

const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
// A per-run title, so the no-party-created checks count only this file's parties
// while other test files insert theirs in parallel.
const TITLE = `Saturday BBQ ${rnd()}`
const BODY = { title: TITLE, template_key: 'bbq', starts_at: '2026-07-04T19:00', location_text: 'The park' }

let ipSeq = 0
const freshIp = () => (h.ip = `203.0.113.${++ipSeq}`)
const post = (body: unknown, headers: Record<string, string> = {}) =>
  create(request('/api/app/v1/parties', { body, headers }), ctx)
const partyCount = async () => (await sb.from('parties').select('id', { count: 'exact', head: true }).eq('title', TITLE)).count

dbDescribe('POST /api/app/v1/parties', () => {
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
    delete process.env.TURNSTILE_SECRET_KEY
    freshIp()
  })

  it('creates an anonymous party tagged source app and returns the four links', async () => {
    freshIp()
    const res = await post(BODY)
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(Object.keys(json).sort()).toEqual(['guestUrl', 'hostToken', 'hostUrl', 'slug'])
    expect(json.guestUrl).toBe(`${site}/p/${json.slug}`)
    expect(json.hostUrl).toBe(`${site}/p/${json.slug}/host/${json.hostToken}`)
    const party = await partyBySlug(json.slug)
    expect(party).toMatchObject({ owner_id: null, template_key: 'bbq', location_text: 'The park' })
    expect(new Date(party.starts_at).toISOString()).toBe('2026-07-04T18:00:00.000Z')
    expect(await itemsOf(party.id)).toHaveLength(seedItemsFor('bbq').length)
    expect(await eventsOf(party.id)).toMatchObject([
      {
        name: 'party_created',
        props: expect.objectContaining({ source: 'app', signed_in: false, remix_of: null, own_remix: false, is_origin_conversion: false }),
      },
    ])
  })

  it('owns the party when a bearer is sent', async () => {
    freshIp()
    const host = await newHost()
    const session = await createSession(host.id)
    const res = await post(BODY, bearer(session))
    expect(res.status).toBe(201)
    const party = await partyBySlug((await res.json()).slug)
    expect(party.owner_id).toBe(host.id)
    expect(await eventsOf(party.id)).toMatchObject([{ props: expect.objectContaining({ source: 'app', signed_in: true }) }])
  })

  it.each([
    ['an unknown key', { ...BODY, via: 'host_again' }, { field: '(body)', message: 'Unrecognized key: "via"' }],
    // "Your turn next" is a web door only: the pickup's fields are unknown keys here.
    ['via=pass_on', { ...BODY, via: 'pass_on' }, { field: '(body)', message: 'Unrecognized key: "via"' }],
    ['show_on_previous', { ...BODY, show_on_previous: 'true' }, { field: '(body)', message: 'Unrecognized key: "show_on_previous"' }],
    ['host_name', { ...BODY, host_name: 'Sam' }, { field: '(body)', message: 'Unrecognized key: "host_name"' }],
    ['a non-string value', { ...BODY, headcount_est: 12 }, { field: 'headcount_est' }],
    ['a starts_at it cannot read', { ...BODY, starts_at: '4th July' }, { field: 'starts_at', message: STARTS_AT_FORMATS }],
    ['a NUL in the title', { ...BODY, title: 'a\u0000b' }, { field: 'title' }],
  ])('refuses %s with 400 invalid_request naming the field', async (_n, body, issue) => {
    freshIp()
    const before = await partyCount()
    const res = await post(body)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('invalid_request')
    expect(json.issues).toEqual([expect.objectContaining(issue)])
    expect(await partyCount()).toBe(before)
  })

  describe('"Find the date": date_options', () => {
    const inDays = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10) + 'T19:00'

    it('a valid list creates the options and leaves the party with no date', async () => {
      freshIp()
      const res = await post({ ...BODY, date_options: `${inDays(9)}, ${inDays(3)},${inDays(5)}` })
      expect(res.status).toBe(201)
      const party = await partyBySlug((await res.json()).slug)
      // starts_at is ignored once dates are offered: the guests decide.
      expect(party.starts_at).toBeNull()
      const { data, error } = await sb.from('date_options').select('starts_at').eq('party_id', party.id).order('starts_at')
      if (error) throw error
      expect(data).toHaveLength(3)
      for (const o of data!) expect(new Date(o.starts_at).getTime()).toBeGreaterThan(Date.now())
    })

    it.each([
      ['one date', () => inDays(3), /at least two/],
      ['seven dates', () => [1, 2, 3, 4, 5, 6, 7].map(inDays).join(','), /at most six/],
      ['a past date', () => `${inDays(3)},2020-01-01T19:00`, /future/],
      ['the same date twice', () => `${inDays(3)},${inDays(3)}`, /only once/],
      ['a date it cannot read', () => `${inDays(3)},next Friday`, /date and time/],
    ])('%s is a 400 with a readable message and creates nothing', async (_n, list, message) => {
      freshIp()
      const before = await partyCount()
      const res = await post({ ...BODY, date_options: list() })
      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json.error).toBe('invalid_request')
      expect(json.issues).toEqual([{ field: 'date_options', message: expect.stringMatching(message) }])
      expect(await partyCount()).toBe(before)
    })
  })

  describe('host this again', () => {
    async function origin(ownerId: string | null) {
      const o = await newParty(ownerId, { template_key: 'bbq' })
      const { error } = await sb.from('items').insert([
        { party_id: o.id, name: 'Ice', qty_needed: 3, sort: 0, icon: 'ice' },
        { party_id: o.id, name: 'Buns', qty_needed: 2, sort: 1 },
      ])
      if (error) throw error
      return o
    }

    it('copies the list with the origin link and credits nothing', async () => {
      freshIp()
      const o = await origin(null)
      const res = await post({ ...BODY, template_key: 'bbq', from: o.slug }, { 'x-host-token': o.token })
      expect(res.status).toBe(201)
      const party = await partyBySlug((await res.json()).slug)
      const items = await itemsOf(party.id)
      expect(items.map((i) => ({ name: i.name, qty_needed: i.qty_needed, icon: i.icon }))).toEqual([
        { name: 'Ice', qty_needed: 3, icon: 'ice' },
        { name: 'Buns', qty_needed: 2, icon: null },
      ])
      const events = await eventsOf(party.id)
      expect(events.map((e) => e.name)).toEqual(['party_created'])
      expect(events[0].props).toMatchObject({ remix_of: o.id, own_remix: true, via: null, remixed_from_origin: true })
    })

    it('with a different template seeds that template, not the origin list', async () => {
      freshIp()
      const o = await origin(null)
      const res = await post({ ...BODY, template_key: 'birthday', from: o.slug }, { 'x-host-token': o.token })
      expect(res.status).toBe(201)
      const party = await partyBySlug((await res.json()).slug)
      const items = await itemsOf(party.id)
      expect(items.map((i) => i.name)).toEqual(seedItemsFor('birthday').map((i) => i.name))
      expect((await eventsOf(party.id))[0].props).toMatchObject({ remix_of: o.id })
    })

    it('is also allowed with the owner session', async () => {
      freshIp()
      const host = await newHost()
      const o = await origin(host.id)
      const res = await post({ ...BODY, from: o.slug }, bearer(await createSession(host.id)))
      expect(res.status).toBe(201)
      const party = await partyBySlug((await res.json()).slug)
      expect(party.owner_id).toBe(host.id)
      expect((await eventsOf(party.id))[0].props).toMatchObject({ remix_of: o.id, own_remix: true })
    })

    it('without the origin capability is 400 from_not_yours and creates nothing', async () => {
      freshIp()
      const owner = await newHost()
      const o = await origin(owner.id)
      const other = await newHost()
      const before = await partyCount()
      const body = { ...BODY, from: o.slug }
      for (const headers of [{}, bearer(await createSession(other.id))]) {
        const res = await post(body, headers)
        expect(res.status).toBe(400)
        expect((await res.json()).error).toBe('from_not_yours')
      }
      expect(await partyCount()).toBe(before)
    })
  })

  it('captcha_required is a 429 pointing at /create when Turnstile would ask', async () => {
    const ip = freshIp()
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = 'site'
    process.env.TURNSTILE_SECRET_KEY = 'secret'
    for (let i = 0; i < 5; i++) await rateLimit(`create:${ip}`, CREATE_PER_IP_HOUR, CREATE_RATE_WINDOW_MS)
    const before = await partyCount()
    const res = await post(BODY)
    expect(res.status).toBe(429)
    const json = await res.json()
    expect(json.error).toBe('captcha_required')
    expect(json.message).toContain(`${site}/create`)
    expect(await partyCount()).toBe(before)
  })

  it('a burst sent at once gets no more than the soft limit past the captcha', async () => {
    freshIp()
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = 'site'
    process.env.TURNSTILE_SECRET_KEY = 'secret'
    const res = await Promise.all(Array.from({ length: 10 }, () => post(BODY)))
    const created = res.filter((r) => r.status === 201)
    expect(created.length).toBeLessThanOrEqual(CREATE_CAPTCHA_SOFT_LIMIT)
    for (const r of res.filter((r) => r.status !== 201)) {
      expect(r.status).toBe(429)
      expect((await r.json()).error).toBe('captcha_required')
    }
  })

  it('rate limit: the 21st party from one IP is 429 rate_limited with Retry-After', async () => {
    freshIp()
    for (let i = 0; i < CREATE_PER_IP_HOUR; i++) expect((await post(BODY)).status).toBe(201)
    const res = await post(BODY)
    expect(res.status).toBe(429)
    expect((await res.json()).error).toBe('rate_limited')
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0)
  })
})

dbDescribe('admin_metrics: app-made parties reported apart', () => {
  type Split = {
    app_parties: number
    app_viewers: number
    app_converters: number
    agent_viewers: number
    viewers: number
  }
  const metrics = async () => {
    const { data, error } = await sb.rpc('admin_metrics')
    if (error) throw new Error(error.message)
    return data as Split
  }
  const tok = () => 'it-app-' + Math.random().toString(36).slice(2, 12)

  it('an app party’s viewer and converter land in the app bucket, not human or agent', async () => {
    const pApp = crypto.randomUUID()
    const pPlain = crypto.randomUUID()
    const [ta1, ta2, th1] = [tok(), tok(), tok()]
    const before = await metrics()

    const ins = await sb.from('events').insert([
      { name: 'party_created', party_id: pApp, props: { source: 'app' } },
      { name: 'party_created', party_id: pPlain, props: {} },
      { name: 'guest_viewed', party_id: pApp, guest_token: ta1, props: {} },
      { name: 'guest_viewed', party_id: pApp, guest_token: ta2, props: {} },
      { name: 'guest_viewed', party_id: pPlain, guest_token: th1, props: {} },
      { name: 'guest_to_host_converted', party_id: crypto.randomUUID(), guest_token: ta1, origin_party_id: pApp, props: {} },
    ])
    expect(ins.error).toBeNull()

    const after = await metrics()
    expect(after.app_parties - before.app_parties).toBe(1)
    expect(after.app_viewers - before.app_viewers).toBe(2)
    expect(after.app_converters - before.app_converters).toBe(1)
    expect(after.agent_viewers - before.agent_viewers).toBe(0)
    const human = (m: Split) => m.viewers - m.agent_viewers - m.app_viewers
    expect(human(after) - human(before)).toBe(1)
  })
})
