import { describe, it, expect, beforeAll, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// The assistant channel against the real local Supabase: POST /api/v1/parties (called
// as a route handler) and the get_party read the MCP tool serves. Self-skips without
// the secret key. next/headers is replaced only to give each test its own client IP,
// so the per-IP caps can be exercised one test at a time.

const h = vi.hoisted(() => ({ ip: '198.51.100.1' }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-forwarded-for': h.ip }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }),
}))

import { POST } from '@/app/api/v1/parties/route'
import { POST as MCP_POST } from '@/app/api/mcp/route'
import {
  getPartyForAgent,
  AGENT_CREATE_PER_IP_HOUR,
  AGENT_CREATE_GLOBAL_DAY,
} from '@/lib/agent-api'
import { rateLimit } from '@/lib/rate-limit'
import { seedItemsFor } from '@/lib/templates'

const URL_ = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip

let sb: SupabaseClient
let ipSeq = 0
const freshIp = () => (h.ip = `198.51.100.${++ipSeq}`)

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request('http://localhost/api/v1/parties', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
}

// The party behind a host_url, plus what was seeded and logged.
async function loadFromHostUrl(hostUrl: string) {
  const m = hostUrl.match(/\/p\/([^/]+)\/host\/([^/]+)$/)
  if (!m) throw new Error('bad host_url ' + hostUrl)
  const { data: party, error } = await sb.from('parties').select('*').eq('host_token', m[2]).single()
  if (error) throw new Error(error.message)
  const [items, songs, events] = await Promise.all([
    sb.from('items').select('name, qty_needed, sort, icon').eq('party_id', party.id).order('sort'),
    sb.from('songs').select('title, artist, added_by_name').eq('party_id', party.id),
    sb.from('events').select('name, origin_party_id, props').eq('party_id', party.id),
  ])
  return { party, slug: m[1], hostToken: m[2], items: items.data ?? [], songs: songs.data ?? [], events: events.data ?? [] }
}

const VALID = {
  title: 'Barbecue at ours',
  template_key: 'bbq',
  starts_at: '2026-11-07T13:00',
  location_text: '12 Example Road',
  host_name: 'Sam',
  items: [
    { name: 'Burgers', qty_needed: 12 },
    { name: 'Ice', qty_needed: 2 },
  ],
  songs: [{ title: 'Here Comes the Sun', artist: 'The Beatles' }],
}

dbDescribe('POST /api/v1/parties', () => {
  beforeAll(() => {
    sb = createClient(URL_, SECRET as string, { auth: { persistSession: false } })
  })

  it("creates the party with the given list and returns only that party's links", async () => {
    freshIp()
    const res = await post(VALID)
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual(['guest_url', 'host_url', 'note', 'starts_at'])
    expect(body.starts_at).toBe('2026-11-07T13:00:00.000Z') // UK local, GMT in November
    expect(body.note).toMatch(/host_url to your user first, privately/)

    const r = await loadFromHostUrl(body.host_url)
    expect(body.guest_url).toMatch(new RegExp(`/p/${r.slug}$`))
    expect(body.guest_url).not.toContain(r.hostToken)
    expect(r.party).toMatchObject({
      title: 'Barbecue at ours',
      template_key: 'bbq',
      location_text: '12 Example Road',
      host_name: 'Sam',
      owner_id: null,
      origin_party_id: null,
      origin_guest_token: null,
    })
    expect(r.items).toEqual([
      { name: 'Burgers', qty_needed: 12, sort: 0, icon: null },
      { name: 'Ice', qty_needed: 2, sort: 1, icon: null },
    ])
    expect(r.songs).toEqual([{ title: 'Here Comes the Sun', artist: 'The Beatles', added_by_name: 'Host' }])
    expect(r.events).toEqual([
      {
        name: 'party_created',
        origin_party_id: null,
        props: expect.objectContaining({
          source: 'agent',
          signed_in: false,
          is_origin_conversion: false,
          remix_of: null,
          via: null,
        }),
      },
    ])
  })

  it('reads a local starts_at in time_zone, and falls back to UK time for a zone that is not real', async () => {
    freshIp()
    const res = await post({ ...VALID, time_zone: 'Europe/Madrid' })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.starts_at).toBe('2026-11-07T12:00:00.000Z') // 13:00 CET
    expect((await loadFromHostUrl(body.host_url)).party.time_zone).toBe('Europe/Madrid')

    freshIp()
    const bad = await (await post({ ...VALID, time_zone: 'Nowhere/Land' })).json()
    expect(bad.starts_at).toBe('2026-11-07T13:00:00.000Z')
    expect((await loadFromHostUrl(bad.host_url)).party.time_zone).toBeNull()
  })

  it('seeds the template when no list is given', async () => {
    freshIp()
    const res = await post({ title: 'Sam turns 40', template_key: 'birthday', items: [] })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.starts_at).toBeNull()
    const r = await loadFromHostUrl(body.host_url)
    expect(r.items.map((i) => i.name)).toEqual(seedItemsFor('birthday').map((s) => s.name))
  })

  it('accepts null for optional fields', async () => {
    freshIp()
    const res = await post({ title: 'Nulls', template_key: 'custom', starts_at: null, location_text: null, items: null })
    expect(res.status).toBe(201)
  })

  it.each(['Saturday', '2026-11-07', '7 Nov 2026 7pm', ''])('rejects starts_at %j and names the formats', async (bad) => {
    freshIp()
    const res = await post({ ...VALID, starts_at: bad })
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('invalid_request')
    expect(body.issues).toEqual([
      { field: 'starts_at', message: expect.stringContaining('2026-11-07T19:00:00Z') },
    ])
    expect(body.issues[0].message).toMatch(/A date on its own is not accepted/)
  })

  it.each(['from', 'via', 'kind'])('refuses %s: an unknown key is named, never ignored', async (key) => {
    freshIp()
    const res = await post({ ...VALID, [key]: 'x' })
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.issues).toEqual([{ field: '(body)', message: `Unrecognized key: "${key}"` }])
  })

  it('accepts a null artist, like every other optional field', async () => {
    freshIp()
    const res = await post({ ...VALID, songs: [{ title: 'Song', artist: null }] })
    expect(res.status).toBe(201)
  })

  it.each([
    ['a NUL in an item name', { items: [{ name: 'Cake\u0000', qty_needed: 1 }] }, 'items.0.name'],
    ['a lone surrogate in the title', { title: 'Party \ud800' }, 'title'],
    ['a NUL in a song artist', { songs: [{ title: 'Song', artist: 'A\u0000' }] }, 'songs.0.artist'],
  ])('refuses %s with a 400, not a 201 with nothing seeded', async (_label, patch, field) => {
    freshIp()
    const res = await post({ ...VALID, ...patch })
    expect(res.status).toBe(400)
    expect((await res.json()).issues).toEqual([{ field, message: expect.stringMatching(/can’t be stored/) }])
  })

  it('names the bad field when template_key is unknown', async () => {
    freshIp()
    const res = await post({ ...VALID, template_key: 'rave' })
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.issues[0].field).toBe('template_key')
    expect(body.issues[0].message).toMatch(/bbq/)
  })

  it('refuses a non-JSON content type (no CORS-free simple requests), bad JSON and oversized bodies', async () => {
    freshIp()
    expect((await post(VALID, { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await post('{nope')).status).toBe(400)
    expect((await post(VALID, { 'content-length': String(70_000) })).status).toBe(413)
    const big = { ...VALID, location_text: 'x'.repeat(70_000) }
    expect((await post(big)).status).toBe(413)
  })

  it('caps creations per IP, with Retry-After, and invalid requests spend nothing', async () => {
    freshIp()
    for (let i = 0; i < 3; i++) expect((await post({ ...VALID, starts_at: 'soon' })).status).toBe(400)
    for (let i = 0; i < AGENT_CREATE_PER_IP_HOUR; i++) expect((await post(VALID)).status).toBe(201)

    const res = await post(VALID)
    expect(res.status).toBe(429)
    const retry = Number(res.headers.get('retry-after'))
    expect(retry).toBeGreaterThan(0)
    expect(retry).toBeLessThanOrEqual(3600)
    expect((await res.json()).message).toMatch(/5 an hour/)

    freshIp() // another address still gets through
    expect((await post(VALID)).status).toBe(201)
  })

  it('serves create_party over MCP from the same per-IP budget as the REST API', async () => {
    freshIp()
    const mcp = (id: number) =>
      MCP_POST(
        new Request('http://localhost/api/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: { name: 'create_party', arguments: { title: 'Over MCP', template_key: 'custom' } },
          }),
        }),
      )
    // The transport answers as JSON or as one SSE event; either way, take the JSON-RPC result.
    const result = async (res: Response) => {
      const text = await res.text()
      const json = text.startsWith('{') ? text : (text.match(/^data: (.*)$/m)?.[1] ?? '')
      return JSON.parse(json).result as { content: { text: string }[]; isError?: boolean }
    }

    const first = await result(await mcp(1))
    expect(first.isError).toBeFalsy()
    const created = JSON.parse(first.content[0].text)
    expect(Object.keys(created).sort()).toEqual(['guest_url', 'host_url', 'note', 'starts_at'])
    const r = await loadFromHostUrl(created.host_url)
    expect(r.events[0].props).toMatchObject({ source: 'agent' })

    for (let i = 1; i < AGENT_CREATE_PER_IP_HOUR; i++) expect((await post(VALID)).status).toBe(201)
    const over = await result(await mcp(2))
    expect(over.isError).toBe(true)
    expect(over.content[0].text).toMatch(/5 an hour/)
  })

  it('the MCP door refuses an oversized body like the REST door, read or unread', async () => {
    freshIp()
    const call = (body: string, headers: Record<string, string> = {}) =>
      MCP_POST(
        new Request('http://localhost/api/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
          body,
        }),
      )
    const big = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'create_party', arguments: { title: 'Big', template_key: 'custom', vibe: 'x'.repeat(70_000) } },
    })
    expect((await call(big)).status).toBe(413)
    expect((await call('{}', { 'content-length': String(70_000) })).status).toBe(413)
  })

  // Last in this block: it exhausts the global budget for the rest of the file.
  it('stops everyone at the global daily cap', async () => {
    while (await rateLimit('api-create:global', AGENT_CREATE_GLOBAL_DAY, 24 * 3600e3)) {
      /* fill the day's budget */
    }
    freshIp()
    const res = await post(VALID)
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('retry-after'))).toBeLessThanOrEqual(24 * 3600)
    const body = await res.json()
    expect(body.error).toBe('daily_limit')
    expect(body.message).toMatch(/\/create/)
  })
})

dbDescribe('get_party (the MCP read)', () => {
  beforeAll(() => {
    sb = createClient(URL_, SECRET as string, { auth: { persistSession: false } })
  })

  it('returns the invitation facts and what is still needed, with no names, tokens or ids', async () => {
    const slug = 'itag' + Math.random().toString(36).slice(2, 10)
    const hostToken = 'h' + Math.random().toString(36).slice(2, 26)
    const { data: party } = await sb
      .from('parties')
      .insert({ guest_slug: slug, host_token: hostToken, title: 'Read me', host_name: 'Alex', location_text: 'Hall', starts_at: '2026-11-07T19:00:00Z' })
      .select('id')
      .single()
    const partyId = party!.id as string
    const { data: items } = await sb
      .from('items')
      .insert([
        { party_id: partyId, name: 'Crisps', qty_needed: 4, sort: 0 },
        { party_id: partyId, name: 'Cake', qty_needed: 1, sort: 1 },
      ])
      .select('id, name')
    const crisps = items!.find((i) => i.name === 'Crisps')!.id
    await sb.from('claims').insert([
      { party_id: partyId, item_id: crisps, qty: 1, guest_name: 'Claimer Name', guest_token: 'tok-claim-secret' },
      { party_id: partyId, item_id: crisps, qty: 2, guest_name: 'Other Claimer', guest_token: 'tok-claim-other' },
    ])
    await sb
      .from('rsvps')
      .insert({ party_id: partyId, guest_name: 'Rsvp Person', status: 'yes', party_size: 2, guest_token: 'tok-rsvp-secret' })

    freshIp()
    const res = await getPartyForAgent(slug, h.ip)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.value).toEqual({
      title: 'Read me',
      starts_at: '2026-11-07T19:00:00.000Z', // the same shape create_party returns
      time_zone: 'Europe/London', // a party with none reads as UK time
      location_text: 'Hall',
      host_name: 'Alex',
      guest_url: expect.stringMatching(new RegExp(`/p/${slug}$`)),
      items: [
        { name: 'Crisps', qty_needed: 4, remaining: 1 },
        { name: 'Cake', qty_needed: 1, remaining: 1 },
      ],
    })
    const out = JSON.stringify(res.value)
    for (const secret of [hostToken, partyId, 'Claimer Name', 'Other Claimer', 'Rsvp Person', 'tok-']) {
      expect(out).not.toContain(secret)
    }

    // A pasted guest link works as well as the bare slug.
    const byUrl = await getPartyForAgent(`https://www.yourparties.com/p/${slug}?x=1`, h.ip)
    expect(byUrl.ok && byUrl.value.title).toBe('Read me')
  })

  it('is a 404 for an unknown party', async () => {
    const res = await getPartyForAgent('no-such-party-xyz', h.ip)
    expect(res).toMatchObject({ ok: false, status: 404, error: 'not_found' })
  })
})

dbDescribe('admin_metrics: assistant-made parties reported apart', () => {
  beforeAll(() => {
    sb = createClient(URL_, SECRET as string, { auth: { persistSession: false } })
  })

  type Split = { agent_parties: number; agent_viewers: number; agent_converters: number; viewers: number }
  const metrics = async () => {
    const { data, error } = await sb.rpc('admin_metrics')
    if (error) throw new Error(error.message)
    return data as Split
  }
  const tok = () => 'it-agent-' + Math.random().toString(36).slice(2, 12)

  it("splits viewers and converters by whether their party's party_created was agent-sourced", async () => {
    const agentParty = crypto.randomUUID()
    const formParty = crypto.randomUUID()
    const [a1, a2, f1] = [tok(), tok(), tok()]
    const before = await metrics()

    const ins = await sb.from('events').insert([
      { name: 'party_created', party_id: agentParty, props: { source: 'agent' } },
      { name: 'party_created', party_id: formParty, props: {} },
      { name: 'guest_viewed', party_id: agentParty, guest_token: a1, props: {} },
      { name: 'guest_viewed', party_id: agentParty, guest_token: a2, props: {} },
      { name: 'guest_viewed', party_id: formParty, guest_token: f1, props: {} },
      // a1 goes on to host: counted on the agent side.
      { name: 'guest_to_host_converted', party_id: crypto.randomUUID(), guest_token: a1, origin_party_id: agentParty, props: {} },
    ])
    expect(ins.error).toBeNull()

    const after = await metrics()
    expect(after.agent_parties - before.agent_parties).toBe(1)
    expect(after.agent_viewers - before.agent_viewers).toBe(2)
    expect(after.agent_converters - before.agent_converters).toBe(1)
    expect(after.viewers - before.viewers).toBe(3) // and all three still count in the overall denominator
  })
})
