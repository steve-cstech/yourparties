import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// A database hiccup is not "party not found". The guest page (and the host
// dashboards, through loadHostView) must fail loudly on a failed read, so the
// error boundary offers a retry, instead of rendering a 404 or a party with its
// bring list, replies or songs silently missing. The guest write choke point says
// "try again", not "Party not found". The public lookups keep returning null for
// their other callers (landing page, OG image, calendar file, track, reports).

vi.mock('@/lib/supabase-server', () => import('../helpers/faulty-server-mock'))

import { disarm, faults } from '../helpers/faulty-client'
import { getPartyPublic, loadGuestData, PartyReadError, resolvePartyIdBySlug } from '@/lib/parties'
import { resolveGuest } from '@/lib/guest-write'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

async function makeParty() {
  const slug = 'it' + rnd(8)
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: 'h' + rnd(24), title: 'Hiccup' })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, slug }
}
const arm = (f: Partial<typeof faults>) => Object.assign(disarm(), f)

dbDescribe('guest page reads under injected failures', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  afterEach(() => disarm())

  it('a missing party is still null, not an error', async () => {
    expect(await loadGuestData('it' + rnd(8), null)).toBeNull()
  })

  it('loads normally with nothing armed', async () => {
    const p = await makeParty()
    const loaded = await loadGuestData(p.slug, null)
    expect(loaded?.partyId).toBe(p.id)
  })

  it('a failed party lookup throws PartyReadError', async () => {
    const p = await makeParty()
    arm({ table: 'parties' })
    await expect(loadGuestData(p.slug, null)).rejects.toBeInstanceOf(PartyReadError)
  })

  for (const table of ['items', 'claims', 'rsvps', 'songs', 'date_options', 'date_votes']) {
    it(`a failed ${table} read throws PartyReadError rather than an empty list`, async () => {
      const p = await makeParty()
      arm({ table })
      await expect(loadGuestData(p.slug, null)).rejects.toBeInstanceOf(PartyReadError)
      // The host branch (loadHostView, the app's GET …/host) fails the same way.
      await expect(loadGuestData(p.slug, null, (t) => t)).rejects.toBeInstanceOf(PartyReadError)
    })
  }

  for (const table of ['parties', 'items', 'rsvps', 'date_votes']) {
    it(`one failed ${table} read is retried and the page loads`, async () => {
      const p = await makeParty()
      arm({ tableFailTimes: { table, times: 1 } })
      const loaded = await loadGuestData(p.slug, null)
      expect(loaded?.partyId).toBe(p.id)
      expect(faults.tableFailTimes?.times).toBe(0)
    })

    it(`a ${table} read that fails twice throws PartyReadError`, async () => {
      const p = await makeParty()
      arm({ tableFailTimes: { table, times: 2 } })
      await expect(loadGuestData(p.slug, null)).rejects.toBeInstanceOf(PartyReadError)
    })
  }

  it('resolveGuest absorbs one failed lookup too', async () => {
    const p = await makeParty()
    arm({ tableFailTimes: { table: 'parties', times: 1 } })
    const res = await resolveGuest(p.slug)
    expect(res.ok ? '' : res.error).not.toMatch(/reach the party/)
  })

  it('the error carries no database detail', async () => {
    const p = await makeParty()
    arm({ table: 'rsvps' })
    const err = await loadGuestData(p.slug, null).catch((e: unknown) => e)
    expect(String((err as Error).message)).not.toMatch(/injected/)
  })

  it('the public lookups keep returning null on a failed read', async () => {
    const p = await makeParty()
    arm({ table: 'parties' })
    expect(await getPartyPublic(p.slug)).toBeNull()
    expect(await resolvePartyIdBySlug(p.slug)).toBeNull()
  })

  it('resolveGuest says "try again" on a failed lookup, and "not found" only for a missing party', async () => {
    const p = await makeParty()
    arm({ table: 'parties' })
    expect(await resolveGuest(p.slug)).toEqual({
      ok: false,
      error: "Couldn't reach the party just now. Please try again.",
    })
    disarm()
    expect(await resolveGuest('it' + rnd(8))).toEqual({ ok: false, error: 'Party not found' })
  })
})
