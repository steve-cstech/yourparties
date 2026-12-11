import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// "Your turn next" against the real local Supabase (self-skips without the secret
// key): a guest picking up a party its host passed on (createParty with
// via=pass_on), the next-party link, and the three host ops. The createParty
// characterisation in create-party.test.ts stays as it is; these are the additions.
//
// As there, next/headers is a per-test cookie jar and client IP, and redirect()
// throws its URL: the action's inputs and output, nothing it decides.

const h = vi.hoisted(() => {
  const demoSlug = 'itdemo' + Math.random().toString(36).slice(2, 10)
  process.env.NEXT_PUBLIC_DEMO_SLUG = demoSlug
  class Redirect extends Error {
    constructor(public url: string) {
      super('redirect ' + url)
    }
  }
  return { demoSlug, jar: new Map<string, string>(), ip: '198.51.100.1', Redirect }
})

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new h.Redirect(url)
  },
}))

vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))

import { createParty } from '@/actions/create-party'
import { hostSetPassOn, hostSetShowOnPrevious, hostHideNextParty } from '@/actions/host'
import { getNextParty, loadGuestData } from '@/lib/parties'
import { createSession } from '@/lib/host-auth'
import { newGuestToken } from '@/lib/tokens'
import { RECAP_GRACE_HOURS } from '@/lib/datetime'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient
let ipSeq = 0

const OVER = () => new Date(Date.now() - (RECAP_GRACE_HOURS + 2) * 3600e3).toISOString()
const SOON = () => new Date(Date.now() + 48 * 3600e3).toISOString()

interface Party {
  id: string
  slug: string
  hostToken: string
}

async function makeHost() {
  const { data, error } = await sb.from('hosts').insert({ email: `po-${rnd()}@example.com` }).select('id').single()
  if (error) throw new Error(error.message)
  return data.id as string
}

async function makeOrigin(
  opts: { slug?: string; ownerId?: string | null; startsAt?: string | null; passedOn?: boolean } = {},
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
      owner_id: opts.ownerId ?? null,
      starts_at: opts.startsAt === undefined ? OVER() : opts.startsAt,
      pass_on_at: opts.passedOn === false ? null : new Date().toISOString(),
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  const id = data.id as string
  const items = await sb.from('items').insert([
    { party_id: id, name: 'Cake', qty_needed: 1, sort: 0, icon: 'cake' },
    { party_id: id, name: 'Balloons', qty_needed: 10, sort: 1 },
  ])
  if (items.error) throw new Error(items.error.message)
  // Guests with emails, so the test can show none of them are copied.
  const rsvp = await sb.from('rsvps').insert({
    party_id: id,
    guest_token: newGuestToken(),
    guest_name: 'Ava',
    status: 'yes',
    party_size: 2,
    reminder_email: `ava-${rnd()}@example.com`,
  })
  if (rsvp.error) throw new Error(rsvp.error.message)
  return { id, slug, hostToken }
}

// A party continuing `prev`, inserted directly (for getNextParty and the ops).
async function makeNext(prev: string, fields: Record<string, unknown> = {}): Promise<Party> {
  const slug = 'it' + rnd(8)
  const hostToken = 'h' + rnd(24)
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: hostToken, title: 'Next one', continues_party_id: prev, show_on_previous: true, ...fields })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, slug, hostToken }
}

function form(fields: Record<string, string>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}

// A reply sent the day before the party (makeOrigin's party started RECAP_GRACE_HOURS
// + 2 hours ago), so it predates the party being over.
const BEFORE_PARTY = () => new Date(Date.now() - (RECAP_GRACE_HOURS + 26) * 3600e3).toISOString()

// Pick up `origin` as one of its guests — the guest cookie from its page AND a reply
// from that cookie (`rsvp`: any status counts, 'no' included) sent `repliedAt`
// (before the party by default) — and load what was written. `cookie: false` is a
// stranger holding only the public link; `rsvp: null` one who opened the page but
// never replied; `token` reuses a guest's cookie (and their existing reply).
async function pickUp(
  origin: Party,
  fields: Record<string, string> = {},
  {
    cookie = true,
    rsvp = 'yes' as 'yes' | 'no' | 'maybe' | null,
    repliedAt = BEFORE_PARTY(),
    token = undefined as string | undefined,
  } = {},
) {
  if (token) {
    h.jar.set(`yp_g_${origin.slug}`, token)
  } else if (cookie) {
    const fresh = newGuestToken()
    h.jar.set(`yp_g_${origin.slug}`, fresh)
    if (rsvp) {
      const r = await sb.from('rsvps').insert({
        party_id: origin.id,
        guest_token: fresh,
        guest_name: 'Sam',
        status: rsvp,
        party_size: 1,
        created_at: repliedAt,
      })
      if (r.error) throw new Error(r.error.message)
    }
  }
  let url = ''
  try {
    await createParty(form({ title: 'Lily’s 8th', template_key: 'birthday', from: origin.slug, via: 'pass_on', ...fields }))
  } catch (e) {
    if (!(e instanceof h.Redirect)) throw e
    url = e.url
  }
  const m = url.match(/^\/created\/(.+)$/)
  if (!m) throw new Error('unexpected redirect: ' + url)
  const { data: party, error } = await sb.from('parties').select('*').eq('host_token', m[1]).single()
  if (error) throw new Error(error.message)
  const [items, rsvps, events] = await Promise.all([
    sb.from('items').select('name, qty_needed, icon').eq('party_id', party.id).order('sort'),
    sb.from('rsvps').select('id').eq('party_id', party.id),
    sb.from('events').select('name, origin_party_id, props').eq('party_id', party.id),
  ])
  const event = (name: string) => (events.data ?? []).filter((e) => e.name === name)
  return { party, items: items.data ?? [], rsvps: rsvps.data ?? [], event }
}

const hostForm = (p: Party, fields: Record<string, string> = {}) =>
  form({ slug: p.slug, host_token: p.hostToken, ...fields })
const row = async (id: string) => (await sb.from('parties').select('*').eq('id', id).single()).data!
// hideNextParty's success: the link is gone AND passing it on is off.
const HIDDEN = {
  ok: true,
  notice: 'Removed. Passing it on is now off, so nobody else can pick it up until you switch it back on.',
}

dbDescribe('Your turn next: picking up a party (createParty via=pass_on)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  beforeEach(() => {
    h.jar.clear()
    h.ip = `198.51.100.${++ipSeq}`
  })

  it('links an honoured pickup to the old party and stores the new host’s name and tick', async () => {
    const origin = await makeOrigin()
    const r = await pickUp(origin, { host_name: 'Sam', show_on_previous: 'on' })
    expect(r.party).toMatchObject({ continues_party_id: origin.id, show_on_previous: true, host_name: 'Sam' })
    const [created] = r.event('party_created')
    expect(created.props).toMatchObject({ via: 'pass_on', remix_of: origin.id, own_remix: false, is_origin_conversion: true })
  })

  it('leaves the tick off when the box is unticked', async () => {
    const origin = await makeOrigin()
    const r = await pickUp(origin, { host_name: 'Sam' })
    expect(r.party).toMatchObject({ continues_party_id: origin.id, show_on_previous: false })
  })

  it('credits the conversion exactly as an ordinary remix would', async () => {
    const origin = await makeOrigin()
    const r = await pickUp(origin)
    expect(r.party.origin_party_id).toBe(origin.id)
    expect(r.event('guest_to_host_converted')).toHaveLength(1)
    expect(r.event('guest_to_host_converted')[0].origin_party_id).toBe(origin.id)
  })

  it('copies the name and the bring list, never the place, the guests or their emails', async () => {
    const origin = await makeOrigin()
    const r = await pickUp(origin)
    expect(r.party.title).toBe('Lily’s 8th') // what the form posted (prefilled from the origin)
    expect(r.items).toEqual([
      { name: 'Cake', qty_needed: 1, icon: 'cake' },
      { name: 'Balloons', qty_needed: 10, icon: null },
    ])
    expect(r.party.location_text).toBeNull()
    expect(r.rsvps).toHaveLength(0)
  })

  it('is not honoured before the party is over: an ordinary remix, still credited', async () => {
    const origin = await makeOrigin({ startsAt: SOON() })
    const r = await pickUp(origin, { host_name: 'Sam', show_on_previous: 'on' })
    expect(r.party).toMatchObject({ continues_party_id: null, show_on_previous: false })
    expect(r.event('party_created')[0].props).toMatchObject({ via: null, is_origin_conversion: true })
  })

  it('is not honoured when the host has not passed it on', async () => {
    const origin = await makeOrigin({ passedOn: false })
    const r = await pickUp(origin, { show_on_previous: 'on' })
    expect(r.party.continues_party_id).toBeNull()
    expect(r.event('party_created')[0].props).toMatchObject({ via: null })
  })

  it('is never honoured for the demo party, and the demo still credits nothing', async () => {
    const demo = await makeOrigin({ slug: h.demoSlug })
    const r = await pickUp(demo, { show_on_previous: 'on' })
    expect(r.party.continues_party_id).toBeNull()
    expect(r.party.origin_party_id).toBeNull()
    expect(r.event('party_created')[0].props).toMatchObject({ via: null, from_demo: true })
  })

  it("never lets the origin's own host pick up their own party, nor credits them", async () => {
    const owner = await makeHost()
    const origin = await makeOrigin({ ownerId: owner })
    h.jar.set('yp_session', await createSession(owner))
    const bySession = await pickUp(origin, { show_on_previous: 'on' })
    expect(bySession.party.continues_party_id).toBeNull()
    expect(bySession.party.origin_party_id).toBeNull()
    expect(bySession.event('party_created')[0].props).toMatchObject({ via: null, own_remix: true })

    h.jar.clear()
    h.jar.set(`yp_host_${origin.id}`, origin.hostToken)
    const byCookie = await pickUp(origin, { show_on_previous: 'on' })
    expect(byCookie.party.continues_party_id).toBeNull()
    expect(byCookie.event('guest_to_host_converted')).toHaveLength(0)
  })

  it('stores a host name given without via=pass_on, but links nothing', async () => {
    const origin = await makeOrigin()
    const r = await pickUp(origin, { via: '', host_name: 'Sam', show_on_previous: 'on' })
    expect(r.party).toMatchObject({ host_name: 'Sam', continues_party_id: null, show_on_previous: false })
  })
})

dbDescribe('Your turn next: only a guest of the old party can be linked', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  beforeEach(() => {
    h.jar.clear()
    h.ip = `198.51.100.${++ipSeq}`
  })

  it('a stranger with only the public link (no guest cookie) creates a party, but it is not linked', async () => {
    const origin = await makeOrigin()
    const r = await pickUp(origin, { host_name: 'Organiser', show_on_previous: 'on' }, { cookie: false })
    expect(r.party).toMatchObject({ continues_party_id: null, show_on_previous: false })
    expect(r.event('party_created')[0].props).toMatchObject({ via: null, remix_of: origin.id })
    expect(await getNextParty(origin.id)).toBeNull()
  })

  it('a guest cookie with no reply to the old party is not enough', async () => {
    const origin = await makeOrigin()
    const r = await pickUp(origin, { show_on_previous: 'on' }, { rsvp: null })
    expect(r.party.continues_party_id).toBeNull()
    expect(r.event('party_created')[0].props).toMatchObject({ via: null })
  })

  it('a reply from a different party does not count', async () => {
    const origin = await makeOrigin()
    const elsewhere = await makeOrigin()
    const token = newGuestToken()
    await sb.from('rsvps').insert({ party_id: elsewhere.id, guest_token: token, guest_name: 'Sam', status: 'yes', party_size: 1 })
    h.jar.set(`yp_g_${origin.slug}`, token)
    const r = await pickUp(origin, { show_on_previous: 'on' }, { cookie: false })
    expect(r.party.continues_party_id).toBeNull()
  })

  it("any reply counts, 'can't go' included", async () => {
    const origin = await makeOrigin()
    for (const status of ['no', 'maybe'] as const) {
      const r = await pickUp(origin, { show_on_previous: 'on' }, { rsvp: status })
      expect(r.party.continues_party_id).toBe(origin.id)
    }
  })

  it('a reply sent once the party is over does not count: anyone holding the link could send one', async () => {
    const origin = await makeOrigin()
    const r = await pickUp(origin, { host_name: 'Organiser', show_on_previous: 'on' }, { rsvp: 'no', repliedAt: new Date().toISOString() })
    expect(r.party).toMatchObject({ continues_party_id: null, show_on_previous: false })
    expect(r.event('party_created')[0].props).toMatchObject({ via: null })
    expect(await getNextParty(origin.id)).toBeNull()
  })

  it('a reply sent during the party counts', async () => {
    const origin = await makeOrigin()
    const during = new Date(Date.now() - RECAP_GRACE_HOURS * 3600e3).toISOString()
    const r = await pickUp(origin, { show_on_previous: 'on' }, { repliedAt: during })
    expect(r.party.continues_party_id).toBe(origin.id)
  })

  it('links one pickup per guest a day, and a guest refused that way leaves the party’s budget for others', async () => {
    const origin = await makeOrigin()
    const first = await pickUp(origin, { show_on_previous: 'on' })
    expect(first.party.continues_party_id).toBe(origin.id)
    const token = h.jar.get(`yp_g_${origin.slug}`)!
    for (let i = 0; i < 5; i++) {
      h.ip = `198.51.100.${++ipSeq}`
      expect((await pickUp(origin, { show_on_previous: 'on' }, { token })).party.continues_party_id).toBeNull()
    }
    // Four more guests: the party's five-a-day budget had only the first spent.
    for (let i = 0; i < 4; i++) {
      h.ip = `198.51.100.${++ipSeq}`
      expect((await pickUp(origin, { show_on_previous: 'on' })).party.continues_party_id).toBe(origin.id)
    }
  })

  it('pickups that are not honoured leave the party’s daily link budget alone', async () => {
    const origin = await makeOrigin()
    const refused = [
      { cookie: false },
      { rsvp: null },
      { rsvp: 'no' as const, repliedAt: new Date().toISOString() },
      { cookie: false },
      { rsvp: null },
      { cookie: false },
    ]
    for (const opts of refused) {
      h.ip = `198.51.100.${++ipSeq}`
      expect((await pickUp(origin, { show_on_previous: 'on' }, opts)).party.continues_party_id).toBeNull()
    }
    // Unfriendly text isn't linked either, and spends nothing.
    h.ip = `198.51.100.${++ipSeq}`
    expect((await pickUp(origin, { title: 'Porn night', show_on_previous: 'on' })).party.continues_party_id).toBeNull()
    for (let i = 0; i < 5; i++) {
      h.ip = `198.51.100.${++ipSeq}`
      expect((await pickUp(origin, { show_on_previous: 'on' })).party.continues_party_id).toBe(origin.id)
    }
  })

  it('a pickup whose title or host name the guest-text filter refuses is created, but never linked', async () => {
    const origin = await makeOrigin()
    const badTitle = await pickUp(origin, { title: 'Porn night', show_on_previous: 'on' })
    expect(badTitle.party).toMatchObject({ title: 'Porn night', continues_party_id: null, show_on_previous: false })
    const badName = await pickUp(origin, { host_name: 'Dildo', show_on_previous: 'on' })
    expect(badName.party).toMatchObject({ continues_party_id: null, show_on_previous: false })
    expect(badName.event('party_created')[0].props).toMatchObject({ via: null })
  })

  it('links at most five pickups per old party a day; later ones are created unlinked', async () => {
    const origin = await makeOrigin()
    const linked: (string | null)[] = []
    for (let i = 0; i < 6; i++) {
      h.ip = `198.51.100.${++ipSeq}`
      const r = await pickUp(origin, { show_on_previous: 'on' })
      linked.push(r.party.continues_party_id)
    }
    expect(linked.slice(0, 5)).toEqual(Array(5).fill(origin.id))
    expect(linked[5]).toBeNull()
    // Another party's budget is its own.
    const other = await makeOrigin()
    expect((await pickUp(other)).party.continues_party_id).toBe(other.id)
  })
})

dbDescribe('Your turn next: the next-party link', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  beforeEach(() => h.jar.clear())

  it('getNextParty returns the earliest shown party: title, host name, slug and date only', async () => {
    const origin = await makeOrigin()
    const ago = (h: number) => new Date(Date.now() - h * 3600e3).toISOString()
    // Inserted in the opposite order to their created_at, so only the ORDER BY can
    // pick the right one: the row inserted last is the earliest shown.
    await makeNext(origin.id, { title: 'Second shown', created_at: ago(1) })
    await makeNext(origin.id, { show_on_previous: false, title: 'Hidden one', created_at: ago(3) })
    const first = await makeNext(origin.id, {
      title: 'First shown',
      host_name: 'Sam',
      location_text: 'Secret place',
      starts_at: SOON(),
      created_at: ago(2),
    })

    const next = await getNextParty(origin.id)
    expect(next).not.toBeNull()
    expect(Object.keys(next!).sort()).toEqual(['hostName', 'slug', 'startsAt', 'timeZone', 'title'])
    expect(next).toMatchObject({ title: 'First shown', hostName: 'Sam', slug: first.slug })
    expect(new Date(next!.startsAt!).getTime()).toBeGreaterThan(Date.now())
  })

  it('skips a next party whose title or host name the guest-text filter refuses', async () => {
    const origin = await makeOrigin()
    const ago = (h: number) => new Date(Date.now() - h * 3600e3).toISOString()
    await makeNext(origin.id, { title: 'Porn night', created_at: ago(3) })
    await makeNext(origin.id, { title: 'Fine title', host_name: 'Dildo', created_at: ago(2) })
    const real = await makeNext(origin.id, { title: 'Lily’s 8th', host_name: 'Sam', created_at: ago(1) })
    expect((await getNextParty(origin.id))?.slug).toBe(real.slug)
  })

  it('reads past more refused next parties than one page holds, so a real one still shows', async () => {
    const origin = await makeOrigin()
    const ago = (m: number) => new Date(Date.now() - m * 60e3).toISOString()
    // Linked with friendly text, then renamed by their hosts (host text isn't filtered).
    for (let i = 0; i < 12; i++) await makeNext(origin.id, { title: 'Porn night', created_at: ago(100 - i) })
    const real = await makeNext(origin.id, { title: 'Lily’s 8th', host_name: 'Sam', created_at: ago(1) })
    expect((await getNextParty(origin.id))?.slug).toBe(real.slug)
  })

  it('is null when no next party is shown', async () => {
    const origin = await makeOrigin()
    await makeNext(origin.id, { show_on_previous: false })
    expect(await getNextParty(origin.id)).toBeNull()
  })

  it('reaches the old party’s guest data, with the passing-on state', async () => {
    const origin = await makeOrigin()
    const next = await makeNext(origin.id, { host_name: 'Sam' })
    const loaded = await loadGuestData(origin.slug, null)
    expect(loaded!.data.nextParty).toMatchObject({ slug: next.slug, hostName: 'Sam' })
    expect(loaded!.data.passOn).toEqual({ active: true, hostName: 'Jo' })
    // Nothing of the next party but those four fields.
    expect(JSON.stringify(loaded!.data)).not.toContain(next.hostToken)
  })

  it('a party not passed on has no passing-on state; one not over is not active', async () => {
    const off = await makeOrigin({ passedOn: false })
    expect((await loadGuestData(off.slug, null))!.data.passOn).toBeNull()
    const early = await makeOrigin({ startsAt: SOON() })
    expect((await loadGuestData(early.slug, null))!.data.passOn).toEqual({ active: false, hostName: 'Jo' })
  })

  it('deleting the old party leaves the new one, no longer continuing anything', async () => {
    const origin = await makeOrigin()
    const next = await makeNext(origin.id)
    await sb.from('parties').delete().eq('id', origin.id)
    expect((await row(next.id)).continues_party_id).toBeNull()
  })

  it('a party can never continue itself', async () => {
    const p = await makeOrigin()
    const { error } = await sb.from('parties').update({ continues_party_id: p.id }).eq('id', p.id)
    expect(error?.code).toBe('23514')
  })
})

dbDescribe('Your turn next: the host ops', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  beforeEach(() => h.jar.clear())

  it('setPassOn: on once the party is over, off at any time', async () => {
    const p = await makeOrigin({ passedOn: false })
    expect(await hostSetPassOn(hostForm(p, { pass_on: 'true' }))).toEqual({ ok: true })
    const first = (await row(p.id)).pass_on_at
    expect(first).not.toBeNull()
    // On again keeps the first time.
    expect(await hostSetPassOn(hostForm(p, { pass_on: 'true' }))).toEqual({ ok: true })
    expect((await row(p.id)).pass_on_at).toBe(first)
    expect(await hostSetPassOn(hostForm(p, { pass_on: 'false' }))).toEqual({ ok: true })
    expect((await row(p.id)).pass_on_at).toBeNull()
  })

  it('setPassOn refuses before the party is over, and for an undated party', async () => {
    const early = await makeOrigin({ startsAt: SOON(), passedOn: false })
    expect(await hostSetPassOn(hostForm(early, { pass_on: 'true' }))).toEqual({
      ok: false,
      error: 'You can pass it on once the party is over.',
    })
    const undated = await makeOrigin({ startsAt: null, passedOn: false })
    expect((await hostSetPassOn(hostForm(undated, { pass_on: 'true' }))).ok).toBe(false)
    expect((await row(early.id)).pass_on_at).toBeNull()
  })

  it('setShowOnPrevious: the new host switches the old page’s link off and on', async () => {
    const origin = await makeOrigin()
    const next = await makeNext(origin.id)
    expect(await hostSetShowOnPrevious(hostForm(next, { show_on_previous: 'false' }))).toEqual({ ok: true })
    expect(await getNextParty(origin.id)).toBeNull()
    expect(await hostSetShowOnPrevious(hostForm(next, { show_on_previous: 'true' }))).toEqual({ ok: true })
    expect((await getNextParty(origin.id))?.slug).toBe(next.slug)
  })

  it('setShowOnPrevious can’t switch the link on once the old host has stopped passing it on', async () => {
    const origin = await makeOrigin()
    const shown = await makeNext(origin.id, { title: 'Claim your refund' })
    const dormant = await makeNext(origin.id, { title: 'Also mine', show_on_previous: false })
    expect(await hostHideNextParty(hostForm(origin, { next_slug: shown.slug }))).toEqual(HIDDEN)
    // The pickup made with the tick off stays linked, but can't now appear on the old page.
    expect(await hostSetShowOnPrevious(hostForm(dormant, { show_on_previous: 'true' }))).toEqual({
      ok: false,
      error: 'The last party’s host has stopped passing it on, so it can’t link here now.',
    })
    expect((await row(dormant.id)).show_on_previous).toBe(false)
    expect(await getNextParty(origin.id)).toBeNull()
    // Switching it off is always allowed.
    expect(await hostSetShowOnPrevious(hostForm(dormant, { show_on_previous: 'false' }))).toEqual({ ok: true })
  })

  it('setShowOnPrevious can’t switch on a pickup made before the old host last passed it on', async () => {
    const origin = await makeOrigin()
    const ago = (h: number) => new Date(Date.now() - h * 3600e3).toISOString()
    // Picked up under an earlier pass-on, which was then switched off and on again.
    const before = await makeNext(origin.id, { show_on_previous: false, created_at: ago(1) })
    expect((await hostSetShowOnPrevious(hostForm(before, { show_on_previous: 'true' }))).ok).toBe(false)
    const after = await makeNext(origin.id, { show_on_previous: false })
    expect(await hostSetShowOnPrevious(hostForm(after, { show_on_previous: 'true' }))).toEqual({ ok: true })
  })

  it('setShowOnPrevious refuses a party that continues nothing', async () => {
    const p = await makeOrigin()
    const res = await hostSetShowOnPrevious(hostForm(p, { show_on_previous: 'true' }))
    expect(res.ok).toBe(false)
    expect((await row(p.id)).show_on_previous).toBe(false)
  })

  it('hideNextParty severs the named link for good; the new host can’t switch it back', async () => {
    const origin = await makeOrigin()
    const next = await makeNext(origin.id)
    expect(await hostHideNextParty(hostForm(origin, { next_slug: next.slug }))).toEqual(HIDDEN)
    expect(await row(next.id)).toMatchObject({ continues_party_id: null, show_on_previous: false })
    expect(await getNextParty(origin.id)).toBeNull()
    expect((await hostSetShowOnPrevious(hostForm(next, { show_on_previous: 'true' }))).ok).toBe(false)
    expect(await getNextParty(origin.id)).toBeNull()
  })

  it('hideNextParty removes only the one next party, so a later real pickup takes its place', async () => {
    const origin = await makeOrigin()
    const ago = (h: number) => new Date(Date.now() - h * 3600e3).toISOString()
    const hijack = await makeNext(origin.id, { title: 'Claim your refund', host_name: 'Organiser', created_at: ago(2) })
    const real = await makeNext(origin.id, { title: 'Lily’s 8th', host_name: 'Sam', created_at: ago(1) })
    expect((await getNextParty(origin.id))?.slug).toBe(hijack.slug)

    expect(await hostHideNextParty(hostForm(origin, { next_slug: hijack.slug }))).toEqual(HIDDEN)
    expect((await row(hijack.id)).continues_party_id).toBeNull()
    expect(await row(real.id)).toMatchObject({ continues_party_id: origin.id, show_on_previous: true })
    expect((await getNextParty(origin.id))?.slug).toBe(real.slug)
  })

  it('hideNextParty also switches passing it on off, so a later pickup is not linked until it is on again', async () => {
    h.ip = `198.51.100.${++ipSeq}`
    const origin = await makeOrigin()
    const hijack = await makeNext(origin.id, { title: 'Claim your refund' })
    expect(await hostHideNextParty(hostForm(origin, { next_slug: hijack.slug }))).toEqual(HIDDEN)
    expect((await row(origin.id)).pass_on_at).toBeNull()

    h.jar.clear()
    const later = await pickUp(origin, { show_on_previous: 'on' })
    expect(later.party.continues_party_id).toBeNull()
    expect(later.event('party_created')[0].props).toMatchObject({ via: null })

    // The old host deliberately passes it on again: pickups are honoured once more.
    h.jar.clear()
    expect(await hostSetPassOn(hostForm(origin, { pass_on: 'true' }))).toEqual({ ok: true })
    h.jar.clear()
    expect((await pickUp(origin, { show_on_previous: 'on' })).party.continues_party_id).toBe(origin.id)
  })

  it('a refused hideNextParty leaves passing it on as it was', async () => {
    const origin = await makeOrigin()
    expect((await hostHideNextParty(hostForm(origin, { next_slug: 'it' + rnd(8) }))).ok).toBe(false)
    expect((await row(origin.id)).pass_on_at).not.toBeNull()
  })

  it('hideNextParty needs the next party named, and refuses one that doesn’t continue the caller’s', async () => {
    const origin = await makeOrigin()
    const next = await makeNext(origin.id)
    expect((await hostHideNextParty(hostForm(origin))).ok).toBe(false)
    expect((await hostHideNextParty(hostForm(origin, { next_slug: 'bad slug!' }))).ok).toBe(false)
    expect((await row(next.id)).continues_party_id).toBe(origin.id)
  })

  it("hideNextParty touches only links to the caller's own party", async () => {
    const mine = await makeOrigin()
    const theirs = await makeOrigin()
    const theirNext = await makeNext(theirs.id)
    // The caller's capability is for `mine`; naming `theirs`' next party reaches nothing.
    expect(await hostHideNextParty(hostForm(mine, { next_slug: theirNext.slug }))).toEqual({
      ok: false,
      error: 'That party doesn’t carry on from yours.',
    })
    expect((await row(theirNext.id)).continues_party_id).toBe(theirs.id)
    // A wrong link for theirs is refused outright.
    expect(
      await hostHideNextParty(hostForm({ ...theirs, hostToken: mine.hostToken }, { next_slug: theirNext.slug })),
    ).toEqual({
      ok: false,
      error: 'forbidden',
    })
    expect((await row(theirNext.id)).continues_party_id).toBe(theirs.id)
  })

  it('the old host’s link can’t switch the new party’s tick, nor the other way', async () => {
    const origin = await makeOrigin()
    const next = await makeNext(origin.id)
    expect(await hostSetShowOnPrevious(hostForm({ ...next, hostToken: origin.hostToken }, { show_on_previous: 'false' }))).toEqual({
      ok: false,
      error: 'forbidden',
    })
    expect(await hostSetPassOn(hostForm({ ...origin, hostToken: next.hostToken }, { pass_on: 'false' }))).toEqual({
      ok: false,
      error: 'forbidden',
    })
    expect((await row(next.id)).show_on_previous).toBe(true)
    expect((await row(origin.id)).pass_on_at).not.toBeNull()
  })
})
