import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// "Find the date" against the real local Supabase (self-skips without the secret key):
// creating a party with dates to vote on, a guest's votes (setDateVotes), the host's
// four ops through both doors, removeGuest, editDetails keeping a picked date, and the
// guest and host view-models.
//
// next/headers is a per-test cookie jar and client IP, redirect() throws its URL,
// after() runs its callback at once, and notifyHost is a recording spy: the code's
// inputs and outputs, nothing it decides.

const h = vi.hoisted(() => {
  class Redirect extends Error {
    constructor(public url: string) {
      super('redirect ' + url)
    }
  }
  return { jar: new Map<string, string>(), ip: '198.51.100.1', Redirect, pushes: [] as unknown[][] }
})

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new h.Redirect(url)
  },
}))
vi.mock('next/server', async (orig) => ({
  ...(await orig<typeof import('next/server')>()),
  after: (fn: () => unknown) => void fn(),
}))
vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))
vi.mock('@/lib/push', async (orig) => ({
  ...(await orig<typeof import('@/lib/push')>()),
  notifyHost: async (...args: unknown[]) => {
    h.pushes.push(args)
    return 'sent'
  },
}))

import { createParty } from '@/actions/create-party'
import { setDateVotes } from '@/actions/date-votes'
import {
  hostAddDateOption,
  hostRemoveDateOption,
  hostPickDate,
  hostReopenDateVote,
  hostEditDetails,
  hostRemoveGuest,
} from '@/actions/host'
import { POST as addRoute } from '@/app/api/app/v1/parties/[slug]/host/dates/route'
import { POST as removeRoute } from '@/app/api/app/v1/parties/[slug]/host/dates/remove/route'
import { POST as pickRoute } from '@/app/api/app/v1/parties/[slug]/host/dates/pick/route'
import { POST as reopenRoute } from '@/app/api/app/v1/parties/[slug]/host/dates/reopen/route'
import { POST as removeGuestRoute } from '@/app/api/app/v1/parties/[slug]/host/guests/remove/route'
import { loadGuestData } from '@/lib/parties'
import { loadHostView } from '@/lib/host-view'
import { guestCookieName, hostCookieName } from '@/lib/identity'
import { newGuestSlug, newGuestToken, newHostToken } from '@/lib/tokens'
import { rateLimit } from '@/lib/rate-limit'
import { partyStartToUtc } from '@/lib/datetime'
import { MAX_DATE_VOTERS_PER_PARTY, MAX_NEW_DATE_VOTERS_PER_IP_PER_PARTY } from '@/lib/limits'
import type { PartyRow } from '@/lib/types'
import { request, slugCtx } from './app-helpers'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip

let sb: SupabaseClient
let ipCounter = 10

const DAY = 24 * 3600e3
const ahead = (days: number) => new Date(Date.now() + days * DAY).toISOString()
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString()

interface Party {
  id: string
  slug: string
  hostToken: string
}

async function makeParty(fields: Record<string, unknown> = {}): Promise<Party> {
  const slug = newGuestSlug()
  const hostToken = newHostToken()
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: hostToken, title: 'Date Vote Party', ...fields })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, slug, hostToken }
}

/** A party with dates to vote on (no date yet): the option ids, earliest first. */
async function votingParty(starts: string[] = [ahead(10), ahead(17), ahead(24)], fields: Record<string, unknown> = {}) {
  const p = await makeParty(fields)
  const { data, error } = await sb
    .from('date_options')
    .insert(starts.map((s) => ({ party_id: p.id, starts_at: s })))
    .select('id, starts_at')
  if (error) throw new Error(error.message)
  const ids = (data ?? [])
    .toSorted((a, b) => new Date(a.starts_at as string).getTime() - new Date(b.starts_at as string).getTime())
    .map((r) => r.id as string)
  return { ...p, options: ids }
}

function guest(p: Party): string {
  const token = newGuestToken()
  h.jar.set(guestCookieName(p.slug), token)
  return token
}
function form(fields: Record<string, string>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}
const vote = (p: Party, ids: string[], name = 'Sam') =>
  setDateVotes(form({ slug: p.slug, option_ids: ids.join(','), ...(ids.length ? { guest_name: name } : {}) }))
const hostForm = (p: Party, fields: Record<string, string> = {}) => form({ slug: p.slug, host_token: p.hostToken, ...fields })
const votesOf = async (p: Party, token?: string) => {
  let q = sb.from('date_votes').select('id, option_id, guest_token, guest_name').eq('party_id', p.id)
  if (token) q = q.eq('guest_token', token)
  return ((await q).data ?? []) as { id: string; option_id: string; guest_token: string; guest_name: string }[]
}
const partyRow = async (id: string) => (await sb.from('parties').select('*').eq('id', id).single()).data as PartyRow
const eventsOf = async (p: Party, name: string) =>
  ((await sb.from('events').select('props, guest_token').eq('party_id', p.id).eq('name', name).order('id')).data ?? []) as {
    props: Record<string, unknown>
    guest_token: string | null
  }[]
async function insertVoters(p: Party, option: string, n: number) {
  const rows = Array.from({ length: n }, (_, i) => ({ option_id: option, party_id: p.id, guest_token: newGuestToken(), guest_name: `V${i}` }))
  const { error } = await sb.from('date_votes').insert(rows)
  if (error) throw new Error(error.message)
}

dbDescribe('Find the date', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  beforeEach(() => {
    h.jar.clear()
    h.pushes.length = 0
    h.ip = `198.51.100.${ipCounter++}`
  })

  describe('creating a party with dates to vote on', () => {
    async function create(fields: Record<string, string>) {
      try {
        await createParty(form({ title: 'When suits?', template_key: 'custom', ...fields }))
      } catch (e) {
        if (!(e instanceof h.Redirect)) throw e
        return e.url
      }
      throw new Error('createParty did not redirect')
    }

    it('stores the options and leaves the date empty', async () => {
      const a = new Date(Date.now() + 9 * DAY)
      const wall = (d: Date) => d.toISOString().slice(0, 10) + 'T19:00'
      const b = new Date(Date.now() + 16 * DAY)
      const url = await create({ date_options: `${wall(b)},${wall(a)}`, starts_at: wall(a) })
      const m = url.match(/^\/created\/(.+)$/)
      expect(m).not.toBeNull()
      const { data: party } = await sb.from('parties').select('id, starts_at').eq('host_token', m![1]).single()
      expect(party?.starts_at).toBeNull()
      const { data: opts } = await sb.from('date_options').select('starts_at').eq('party_id', party!.id).order('starts_at')
      expect((opts ?? []).map((o) => new Date(o.starts_at as string).toISOString())).toEqual([
        partyStartToUtc(wall(a)),
        partyStartToUtc(wall(b)),
      ])
    })

    it('refuses one date, a past date or a duplicate, with the dates’ own error', async () => {
      const wall = (d: number) => new Date(Date.now() + d * DAY).toISOString().slice(0, 10) + 'T19:00'
      expect(await create({ date_options: wall(5) })).toMatch(/^\/create\?error=dates/)
      expect(await create({ date_options: `${wall(-5)},${wall(5)}` })).toMatch(/^\/create\?error=dates/)
      expect(await create({ date_options: `${wall(5)},${wall(5)}` })).toMatch(/^\/create\?error=dates/)
    })
  })

  describe('a guest votes (setDateVotes)', () => {
    it('ticks, changes and withdraws, keeping one row per option', async () => {
      const p = await votingParty()
      const [a, b, c] = p.options
      const token = guest(p)
      expect(await vote(p, [a, b], 'Ava')).toEqual({ ok: true })
      expect((await votesOf(p, token)).map((v) => v.option_id).toSorted()).toEqual([a, b].toSorted())
      expect((await votesOf(p, token))[0].guest_name).toBe('Ava')

      expect(await vote(p, [b, c], 'Ava B')).toEqual({ ok: true })
      const after = await votesOf(p, token)
      expect(after.map((v) => v.option_id).toSorted()).toEqual([b, c].toSorted())
      expect(after.every((v) => v.guest_name === 'Ava B')).toBe(true)

      expect(await vote(p, [])).toEqual({ ok: true })
      expect(await votesOf(p, token)).toEqual([])
    })

    it('needs a name to vote, and refuses a malformed or repeated list', async () => {
      const p = await votingParty()
      guest(p)
      expect(await setDateVotes(form({ slug: p.slug, option_ids: p.options[0] }))).toMatchObject({ ok: false, error: 'Please add your name' })
      expect(await vote(p, ['not-a-uuid'])).toEqual({ ok: false, error: 'Invalid input' })
      expect(await vote(p, [p.options[0], p.options[0]])).toEqual({ ok: false, error: 'Invalid input' })
    })

    it('refuses an option from another party, and the database refuses a cross-party row itself', async () => {
      const p = await votingParty()
      const other = await votingParty()
      const token = guest(p)
      expect(await vote(p, [other.options[0]])).toEqual({ ok: false, error: 'That date isn’t on this party.' })
      expect(await votesOf(other)).toEqual([])
      const direct = await sb
        .from('date_votes')
        .insert({ option_id: other.options[0], party_id: p.id, guest_token: token, guest_name: 'Sam' })
      expect(direct.error?.code).toBe('23503')
    })

    it('ticks only while voting is open: not once a date is picked, nor when every option has passed', async () => {
      const picked = await votingParty(undefined, { starts_at: ahead(10) })
      guest(picked)
      expect(await vote(picked, [picked.options[0]])).toEqual({ ok: false, error: 'Voting on the date has closed.' })

      const stale = await votingParty([ago(2), ago(1)])
      guest(stale)
      expect(await vote(stale, [stale.options[0]])).toEqual({ ok: false, error: 'Voting on the date has closed.' })
    })

    it('withdraws even after a date is picked or every option has passed, so a name can always come off', async () => {
      const p = await votingParty()
      const token = guest(p)
      expect(await vote(p, [p.options[0], p.options[1]], 'Sam Jones')).toEqual({ ok: true })
      expect(await hostPickDate(hostForm(p, { option_id: p.options[0] }))).toEqual({ ok: true })
      expect(await vote(p, [])).toEqual({ ok: true })
      expect(await votesOf(p, token)).toEqual([])

      const stale = await votingParty([ago(2), ago(1)])
      const staleToken = guest(stale)
      await sb.from('date_votes').insert({ option_id: stale.options[0], party_id: stale.id, guest_token: staleToken, guest_name: 'Sam' })
      expect(await vote(stale, [])).toEqual({ ok: true })
      expect(await votesOf(stale, staleToken)).toEqual([])

      // A removed guest after the pick too, and a party with no options is a no-op.
      const removed = await votingParty()
      const removedToken = guest(removed)
      expect(await vote(removed, [removed.options[0]])).toEqual({ ok: true })
      await hostPickDate(hostForm(removed, { option_id: removed.options[0] }))
      await sb.from('party_guest_blocks').insert({ party_id: removed.id, guest_token: removedToken })
      expect(await vote(removed, [])).toEqual({ ok: true })
      expect(await votesOf(removed, removedToken)).toEqual([])

      const none = await makeParty()
      guest(none)
      expect(await vote(none, [])).toEqual({ ok: true })
    })

    it('withdrawing and voting again is not a new voter: no second push, no second hit on the address budget', async () => {
      const p = await votingParty()
      const key = `date-voter:${p.id}:${h.ip}`
      for (let i = 0; i < MAX_NEW_DATE_VOTERS_PER_IP_PER_PARTY - 1; i++) await rateLimit(key, MAX_NEW_DATE_VOTERS_PER_IP_PER_PARTY, DAY)
      guest(p)
      expect(await vote(p, [p.options[0]], 'Ava')).toEqual({ ok: true })
      expect(await vote(p, [])).toEqual({ ok: true })
      expect(await vote(p, [p.options[1]], 'Ava')).toEqual({ ok: true })
      // The host removing the only date they ticked empties their votes the same way.
      expect(await hostRemoveDateOption(hostForm(p, { option_id: p.options[1] }))).toEqual({ ok: true })
      expect(await vote(p, [p.options[2]], 'Ava')).toEqual({ ok: true })
      expect(h.pushes).toEqual([[p.id, 'date_vote', 'Ava']])
    })

    it('can’t newly tick an option that has passed, but keeps an old tick on it', async () => {
      const p = await votingParty([ago(1), ahead(5)])
      const [past, future] = p.options
      const token = guest(p)
      expect(await vote(p, [past, future])).toEqual({ ok: false, error: 'That date has already passed.' })
      await sb.from('date_votes').insert({ option_id: past, party_id: p.id, guest_token: token, guest_name: 'Sam' })
      expect(await vote(p, [past, future])).toEqual({ ok: true })
      expect((await votesOf(p, token)).length).toBe(2)
    })

    it('a removed guest can withdraw but not add', async () => {
      const p = await votingParty()
      const token = guest(p)
      expect(await vote(p, [p.options[0]])).toEqual({ ok: true })
      await sb.from('party_guest_blocks').insert({ party_id: p.id, guest_token: token })
      expect(await vote(p, [p.options[0], p.options[1]])).toEqual({ ok: false, error: 'The host has removed you from this party.' })
      expect(await vote(p, [])).toEqual({ ok: true })
      expect(await votesOf(p, token)).toEqual([])
    })

    it(`caps the party at ${MAX_DATE_VOTERS_PER_PARTY} voters; a voter already in can still change`, async () => {
      const p = await votingParty()
      const insider = guest(p)
      expect(await vote(p, [p.options[0]])).toEqual({ ok: true })
      await insertVoters(p, p.options[1], MAX_DATE_VOTERS_PER_PARTY - 1)
      guest(p)
      expect(await vote(p, [p.options[0]])).toEqual({ ok: false, error: 'This party has reached its limit of votes.' })
      h.jar.set(guestCookieName(p.slug), insider)
      expect(await vote(p, [p.options[2]])).toEqual({ ok: true })
    })

    it(`caps new voters from one address at ${MAX_NEW_DATE_VOTERS_PER_IP_PER_PARTY} a day per party, party cap checked first`, async () => {
      const p = await votingParty()
      const key = `date-voter:${p.id}:${h.ip}`
      for (let i = 0; i < MAX_NEW_DATE_VOTERS_PER_IP_PER_PARTY - 1; i++) await rateLimit(key, MAX_NEW_DATE_VOTERS_PER_IP_PER_PARTY, DAY)
      guest(p)
      expect(await vote(p, [p.options[0]])).toEqual({ ok: true })
      const changer = h.jar.get(guestCookieName(p.slug))!
      guest(p)
      expect(await vote(p, [p.options[0]])).toEqual({ ok: false, error: 'Too many new votes from here for this party today.' })
      // Changing an existing vote isn't a new voter.
      h.jar.set(guestCookieName(p.slug), changer)
      expect(await vote(p, [p.options[1]])).toEqual({ ok: true })

      // A full party refuses before the address budget is spent.
      const full = await votingParty()
      await insertVoters(full, full.options[0], MAX_DATE_VOTERS_PER_PARTY)
      guest(full)
      const fullKey = `date-voter:${full.id}:${h.ip}`
      expect(await vote(full, [full.options[0]])).toMatchObject({ ok: false, error: 'This party has reached its limit of votes.' })
      // The address still has all of its budget for that party.
      for (let i = 0; i < MAX_NEW_DATE_VOTERS_PER_IP_PER_PARTY; i++) {
        expect(await rateLimit(fullKey, MAX_NEW_DATE_VOTERS_PER_IP_PER_PARTY, DAY)).toBe(true)
      }
    })

    it('logs date_voted for a guest (not the host), and pushes the host on the first vote only', async () => {
      const p = await votingParty()
      const token = guest(p)
      await vote(p, [p.options[0]], 'Ava')
      await vote(p, [p.options[0], p.options[1]], 'Ava')
      await vote(p, [])
      const events = await eventsOf(p, 'date_voted')
      expect(events.map((e) => e.props)).toEqual([{ options: 1 }, { options: 2 }])
      expect(events.every((e) => e.guest_token === token)).toBe(true)
      expect(h.pushes).toEqual([[p.id, 'date_vote', 'Ava']])

      // The host's own clicks (a valid host cookie) neither log nor notify.
      h.pushes.length = 0
      const hostP = await votingParty()
      guest(hostP)
      h.jar.set(hostCookieName(hostP.id), hostP.hostToken)
      expect(await vote(hostP, [hostP.options[0]])).toEqual({ ok: true })
      expect(await eventsOf(hostP, 'date_voted')).toEqual([])
      expect(h.pushes).toEqual([])
    })
  })

  describe('the host', () => {
    it('adds a date: future only, no duplicates, at most six, and not once a date is picked', async () => {
      const p = await votingParty([ahead(3), ahead(4)])
      expect(await hostAddDateOption(hostForm(p, { starts_at: 'nope' }))).toMatchObject({ ok: false })
      expect(await hostAddDateOption(hostForm(p, { starts_at: ago(1) }))).toEqual({ ok: false, error: 'Pick dates in the future.' })
      const [existing] = (await sb.from('date_options').select('starts_at').eq('party_id', p.id).limit(1)).data!
      expect(await hostAddDateOption(hostForm(p, { starts_at: existing.starts_at as string }))).toEqual({
        ok: false,
        error: 'That date is already on the list.',
      })
      for (const d of [5, 6, 7, 8]) expect(await hostAddDateOption(hostForm(p, { starts_at: ahead(d) }))).toEqual({ ok: true })
      expect(await hostAddDateOption(hostForm(p, { starts_at: ahead(9) }))).toEqual({ ok: false, error: 'You can offer up to six dates.' })

      const picked = await votingParty(undefined, { starts_at: ahead(10) })
      expect(await hostAddDateOption(hostForm(picked, { starts_at: ahead(11) }))).toEqual({
        ok: false,
        error: 'A date is already set. Reopen the vote to offer more.',
      })
    })

    it('removes a date, its votes going with it, scoped to the party', async () => {
      const p = await votingParty()
      const other = await votingParty()
      guest(p)
      await vote(p, [p.options[0], p.options[1]])
      expect(await hostRemoveDateOption(hostForm(p, { option_id: other.options[0] }))).toEqual({
        ok: false,
        error: 'That date isn’t on this party.',
      })
      expect(await hostRemoveDateOption(hostForm(p, { option_id: 'x' }))).toEqual({ ok: false, error: 'Invalid input' })
      expect(await hostRemoveDateOption(hostForm(p, { option_id: p.options[0] }))).toEqual({ ok: true })
      expect((await votesOf(p)).map((v) => v.option_id)).toEqual([p.options[1]])
      expect((await sb.from('date_options').select('id').eq('party_id', other.id)).data?.length).toBe(3)
    })

    it('picks once: the date comes from the option, two picks at once leave one winner, and date_picked is logged', async () => {
      const p = await votingParty()
      guest(p)
      await vote(p, [p.options[1]])
      const other = await votingParty()
      expect(await hostPickDate(hostForm(p, { option_id: other.options[0] }))).toEqual({ ok: false, error: 'That date isn’t on this party.' })

      const results = await Promise.all([
        hostPickDate(hostForm(p, { option_id: p.options[0] })),
        hostPickDate(hostForm(p, { option_id: p.options[1] })),
      ])
      expect(results.filter((r) => r.ok)).toHaveLength(1)
      expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: 'A date has already been picked.' }])
      const winner = results[0].ok ? 0 : 1
      const { data: opt } = await sb.from('date_options').select('starts_at').eq('id', p.options[winner]).single()
      expect(new Date((await partyRow(p.id)).starts_at!).getTime()).toBe(new Date(opt!.starts_at as string).getTime())
      const events = await eventsOf(p, 'date_picked')
      expect(events).toHaveLength(1)
      expect(events[0].props).toEqual({ option_votes: winner === 1 ? 1 : 0, options: 3 })
    })

    it('can’t pick a date that has passed', async () => {
      const p = await votingParty([ago(1), ahead(3)])
      expect(await hostPickDate(hostForm(p, { option_id: p.options[0] }))).toEqual({ ok: false, error: 'That date has already passed.' })
      expect((await partyRow(p.id)).starts_at).toBeNull()
    })

    it('reopens a picked vote while an option is ahead, and keeps the votes', async () => {
      const p = await votingParty()
      guest(p)
      await vote(p, [p.options[0]])
      expect(await hostPickDate(hostForm(p, { option_id: p.options[0] }))).toEqual({ ok: true })
      expect(await hostReopenDateVote(hostForm(p))).toEqual({ ok: true })
      expect((await partyRow(p.id)).starts_at).toBeNull()
      expect(await votesOf(p)).toHaveLength(1)

      const plain = await makeParty({ starts_at: ahead(3) })
      expect(await hostReopenDateVote(hostForm(plain))).toEqual({ ok: false, error: 'This party has no dates to vote on.' })
      expect((await partyRow(plain.id)).starts_at).not.toBeNull()

      const stale = await votingParty([ago(3), ago(2)], { starts_at: ago(2) })
      expect(await hostReopenDateVote(hostForm(stale))).toEqual({
        ok: false,
        error: 'Every date offered has passed. Change the date in Party details instead.',
      })
    })

    it('editDetails with an empty date keeps a picked date when options exist (reopening is its own op)', async () => {
      const details = { title: 'Date Vote Party', starts_at: '' }
      const p = await votingParty()
      await hostPickDate(hostForm(p, { option_id: p.options[0] }))
      const picked = (await partyRow(p.id)).starts_at
      expect(await hostEditDetails(hostForm(p, details))).toEqual({ ok: true })
      expect((await partyRow(p.id)).starts_at).toBe(picked)
      expect((await sb.from('date_options').select('id').eq('party_id', p.id)).data).toHaveLength(3)

      // A typed date still changes it.
      expect(await hostEditDetails(hostForm(p, { ...details, starts_at: '2030-06-01T19:00' }))).toEqual({ ok: true })
      expect(new Date((await partyRow(p.id)).starts_at!).toISOString()).toBe(partyStartToUtc('2030-06-01T19:00'))

      // Without options, blank still clears it, as before.
      const plain = await makeParty({ starts_at: ahead(3) })
      expect(await hostEditDetails(hostForm(plain, details))).toEqual({ ok: true })
      expect((await partyRow(plain.id)).starts_at).toBeNull()
    })

    it('removeGuest takes a vote as its handle and purges the guest’s votes', async () => {
      const p = await votingParty()
      const token = guest(p)
      await vote(p, [p.options[0], p.options[1]])
      const { error } = await sb.from('songs').insert({ party_id: p.id, title: 'Tune', guest_token: token, added_by_name: 'Sam' })
      if (error) throw new Error(error.message)
      const stay = guest(p)
      await vote(p, [p.options[0]], 'Bo')
      const other = await votingParty()
      guest(other)
      await vote(other, [other.options[0]])
      const otherVote = (await votesOf(other))[0].id

      expect(await hostRemoveGuest(hostForm(p, { vote_id: otherVote }))).toEqual({ ok: false, error: 'That guest is no longer on this party' })
      const handle = (await votesOf(p, token))[0].id
      expect(await hostRemoveGuest(hostForm(p, { vote_id: handle }))).toEqual({ ok: true })
      expect(await votesOf(p, token)).toEqual([])
      expect(await votesOf(p, stay)).toHaveLength(1)
      expect((await sb.from('songs').select('id').eq('party_id', p.id)).data).toEqual([])
      expect((await sb.from('party_guest_blocks').select('guest_token').eq('party_id', p.id)).data).toEqual([{ guest_token: token }])
      expect(await votesOf(other)).toHaveLength(1)
    })

    it('through the app routes: the same ops, exact key lists', async () => {
      const p = await votingParty()
      const call = (route: typeof addRoute, path: string, body?: unknown) =>
        route(request(`/api/app/v1/parties/${p.slug}/host/${path}`, { body: body ?? {}, headers: { 'x-host-token': p.hostToken } }), slugCtx(p.slug))

      expect((await call(addRoute, 'dates', { starts_at: ahead(30), extra: '1' })).status).toBe(400)
      const added = await call(addRoute, 'dates', { starts_at: ahead(30) })
      expect(added.status).toBe(200)
      expect((await sb.from('date_options').select('id').eq('party_id', p.id)).data).toHaveLength(4)

      expect((await call(removeRoute, 'dates/remove', { option_id: p.options[2] })).status).toBe(200)
      const pick = await call(pickRoute, 'dates/pick', { option_id: p.options[0] })
      expect(pick.status).toBe(200)
      expect((await partyRow(p.id)).starts_at).not.toBeNull()
      const again = await call(pickRoute, 'dates/pick', { option_id: p.options[1] })
      expect(again.status).toBe(400)
      expect((await again.json()).message).toBe('A date has already been picked.')
      expect((await call(reopenRoute, 'dates/reopen')).status).toBe(200)
      expect((await partyRow(p.id)).starts_at).toBeNull()

      guest(p)
      await vote(p, [p.options[1]])
      const voteId = (await votesOf(p))[0].id
      expect((await call(removeGuestRoute, 'guests/remove', { vote_id: voteId })).status).toBe(200)
      expect(await votesOf(p)).toEqual([])
    })
  })

  describe('the view-models', () => {
    it('the guest page: state, tallies, the viewer’s ticks; names only while the guest list shows; never a token', async () => {
      const p = await votingParty()
      const ava = guest(p)
      await vote(p, [p.options[0], p.options[1]], 'Ava')
      guest(p)
      await vote(p, [p.options[0]], 'Ben')

      const loaded = await loadGuestData(p.slug, ava)
      const dv = loaded!.data.dateVote!
      expect(dv).toMatchObject({ state: 'open', myOptionIds: [p.options[0], p.options[1]], voterCount: 2, votersHidden: false })
      expect(dv.options.map((o) => [o.id, o.count, o.voters, o.mine])).toEqual([
        [p.options[0], 2, ['Ava', 'Ben'], true],
        [p.options[1], 1, ['Ava'], true],
        [p.options[2], 0, [], false],
      ])
      expect(JSON.stringify(loaded)).not.toContain(ava)

      await sb.from('parties').update({ guest_list_visible: false }).eq('id', p.id)
      const hidden = (await loadGuestData(p.slug, ava))!.data.dateVote!
      expect(hidden.votersHidden).toBe(true)
      expect(hidden.options.map((o) => [o.count, o.voters])).toEqual([[2, []], [1, []], [0, []]])
      expect(JSON.stringify(hidden)).not.toMatch(/Ava|Ben/)

      const plain = await makeParty()
      expect((await loadGuestData(plain.slug, null))!.data.dateVote).toBeNull()
    })

    it('the host dashboard: every voter with a vote id and guestKey, even with the list hidden; pickable; never a token', async () => {
      const p = await votingParty(undefined, { guest_list_visible: false })
      const ava = guest(p)
      await vote(p, [p.options[0]], 'Ava')
      const view = await loadHostView(await partyRow(p.id), null)
      const dv = view!.dateVote!
      expect(dv).toMatchObject({ state: 'open', canPick: true, canAddOption: true, canReopen: false, voterCount: 1 })
      const voter = dv.options[0].voters[0]
      expect(voter).toMatchObject({ name: 'Ava', voteId: (await votesOf(p, ava))[0].id })
      expect(voter.guestKey).toMatch(/^[0-9a-f]{16}$/)
      expect(JSON.stringify(view)).not.toContain(ava)
    })
  })
})
