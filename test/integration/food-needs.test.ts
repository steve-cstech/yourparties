import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// "Have we got enough?" food needs: a guest ticks them when replying, only the host
// sees them, and the host can add "Vegetarian option ×3" to the list in one tap.
// Pinned here: what submitRsvp writes, keeps and clears; that no guest view ever
// carries another guest's ticks (only the viewer's own, as myDietary); the host
// view's summary; and the addFoodItem op through both doors.
// Runs against the real local Supabase; self-skips without the secret key.

const h = vi.hoisted(() => ({ jar: new Map<string, string>(), ip: '198.51.100.1' }))

vi.mock('next/server', async (orig) => ({
  ...(await orig<typeof import('next/server')>()),
  after: (fn: () => unknown) => void fn(),
}))
vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))

import { submitRsvp } from '@/actions/rsvp'
import { hostAddFoodItem } from '@/actions/host'
import { POST as foodRoute } from '@/app/api/app/v1/parties/[slug]/host/items/food/route'
import { loadGuestData } from '@/lib/parties'
import { loadHostView } from '@/lib/host-view'
import { guestCookieName } from '@/lib/identity'
import { newGuestSlug, newGuestToken, newHostToken } from '@/lib/tokens'
import { MAX_ITEMS_PER_PARTY } from '@/lib/validation'
import type { PartyRow } from '@/lib/types'
import { request, slugCtx } from './app-helpers'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip

let sb: SupabaseClient
let ipCounter = 10

interface Party {
  id: string
  slug: string
  hostToken: string
}

async function makeParty(): Promise<Party> {
  const slug = newGuestSlug()
  const hostToken = newHostToken()
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: hostToken, title: 'Food Needs Party' })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, slug, hostToken }
}
const partyRow = async (id: string) => (await sb.from('parties').select('*').eq('id', id).single()).data as PartyRow

/** A guest on this party: the per-party cookie, as middleware would have set it. */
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
const reply = (p: Party, fields: Record<string, string> = {}) =>
  submitRsvp(form({ slug: p.slug, status: 'yes', party_size: '1', guest_name: 'Sam', ...fields }))
const dietaryOf = async (p: Party, token: string) =>
  ((await sb.from('rsvps').select('dietary').eq('party_id', p.id).eq('guest_token', token).single()).data as { dietary: string[] })
    .dietary
async function ticked(p: Party, name: string, dietary: string[], status = 'yes') {
  const { error } = await sb
    .from('rsvps')
    .insert({ party_id: p.id, guest_token: newGuestToken(), guest_name: name, status, party_size: 1, dietary })
  if (error) throw new Error(error.message)
}
const hostForm = (p: Party, fields: Record<string, string>) => form({ slug: p.slug, host_token: p.hostToken, ...fields })
const itemsOf = async (p: Party) =>
  ((await sb.from('items').select('name, qty_needed, covers').eq('party_id', p.id).order('sort')).data ?? []) as {
    name: string
    qty_needed: number
    covers: string | null
  }[]

dbDescribe('food needs', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  beforeEach(() => {
    h.jar.clear()
    h.ip = `198.51.100.${ipCounter++}`
  })

  describe('submitRsvp', () => {
    it('writes the ticks when sent, keeps them when absent, and clears them on none', async () => {
      const p = await makeParty()
      const token = guest(p)
      expect(await reply(p, { dietary: 'vegan,gluten_free' })).toEqual({ ok: true })
      expect(await dietaryOf(p, token)).toEqual(['vegan', 'gluten_free'])

      // A later reply without the field (a plus-one change, a reminder address) keeps them.
      expect(await reply(p, { party_size: '2' })).toEqual({ ok: true })
      expect(await dietaryOf(p, token)).toEqual(['vegan', 'gluten_free'])

      expect(await reply(p, { dietary: 'none' })).toEqual({ ok: true })
      expect(await dietaryOf(p, token)).toEqual([])
    })

    it("clears them on a can't-go reply, even one that sends ticks", async () => {
      const p = await makeParty()
      const token = guest(p)
      await reply(p, { dietary: 'halal' })
      expect(await reply(p, { status: 'no' })).toEqual({ ok: true })
      expect(await dietaryOf(p, token)).toEqual([])
      expect(await reply(p, { status: 'no', dietary: 'kosher' })).toEqual({ ok: true })
      expect(await dietaryOf(p, token)).toEqual([])
    })

    it('refuses an unknown need with a readable message and writes nothing', async () => {
      const p = await makeParty()
      const token = guest(p)
      await reply(p, { dietary: 'vegetarian' })
      expect(await reply(p, { dietary: 'vegetarian,carnivore' })).toEqual({ ok: false, error: 'Choose food needs from the list.' })
      expect(await dietaryOf(p, token)).toEqual(['vegetarian'])
    })
  })

  describe('the guest view never carries another guest’s ticks', () => {
    it('gives the viewer their own as myDietary, and nothing about anyone else', async () => {
      const p = await makeParty()
      const mine = guest(p)
      await reply(p, { guest_name: 'Sam', dietary: 'vegan' })
      // Another guest, with needs the viewer must never see.
      await ticked(p, 'Jo', ['nut_allergy', 'kosher', 'no_alcohol'])

      const asSam = (await loadGuestData(p.slug, mine))!.data
      expect(asSam.myDietary).toEqual(['vegan'])
      const json = JSON.stringify(asSam)
      expect(json).not.toMatch(/nut_allergy|kosher|no_alcohol/)
      expect(json).not.toMatch(/"dietary"/)
      expect(json).not.toMatch(/covers/)
      for (const r of asSam.rsvps) expect(r).not.toHaveProperty('dietary')

      // A third guest who has ticked nothing sees no one's.
      const stranger = (await loadGuestData(p.slug, newGuestToken()))!.data
      expect(stranger.myDietary).toEqual([])
      expect(JSON.stringify(stranger)).not.toMatch(/vegan|nut_allergy|kosher|no_alcohol|"dietary"/)
      const anon = (await loadGuestData(p.slug, null))!.data
      expect(JSON.stringify(anon)).not.toMatch(/vegan|nut_allergy|kosher|no_alcohol|"dietary"/)
    })
  })

  describe('the host view', () => {
    it('summarises who ticked what, with labels, and whether the list covers it', async () => {
      const p = await makeParty()
      await ticked(p, 'Sam', ['vegetarian', 'gluten_free'])
      await ticked(p, 'Jo', ['vegetarian'], 'maybe')
      await ticked(p, 'Al', ['vegetarian'], 'no') // can't go: not counted
      await sb.from('items').insert({ party_id: p.id, name: 'GF bread', qty_needed: 1, sort: 0, covers: 'gluten_free' })

      const view = (await loadHostView(await partyRow(p.id), null))!
      expect(view.foodNeeds).toEqual({
        needs: [
          {
            key: 'vegetarian',
            label: 'Vegetarian',
            count: 2,
            names: ['Sam', 'Jo'],
            itemName: 'Vegetarian option',
            itemQty: 2,
            covered: false,
            summary: 'Vegetarian ×2',
          },
          {
            key: 'gluten_free',
            label: 'Gluten-free',
            count: 1,
            names: ['Sam'],
            itemName: 'Gluten-free option',
            itemQty: 1,
            covered: true,
            summary: 'Gluten-free ×1',
          },
        ],
        summary: 'Vegetarian ×2, Gluten-free ×1',
      })
      // The roster rows carry each guest's own ticks for the dashboard; the items their cover.
      expect(view.rsvps.find((r) => r.guest_name === 'Sam')!.dietary).toEqual(['vegetarian', 'gluten_free'])
      expect(view.items[0].covers).toBe('gluten_free')
    })

    it('is null when nobody has ticked anything', async () => {
      const p = await makeParty()
      await ticked(p, 'Sam', [])
      expect((await loadHostView(await partyRow(p.id), null))!.foodNeeds).toBeNull()
    })
  })

  describe('addFoodItem', () => {
    it('adds the need’s item sized to how many ticked it, once', async () => {
      const p = await makeParty()
      await ticked(p, 'Sam', ['vegetarian'])
      await ticked(p, 'Jo', ['vegetarian', 'vegan'], 'maybe')
      await ticked(p, 'Al', ['vegetarian'], 'no')
      await sb.from('items').insert({ party_id: p.id, name: 'Ice', qty_needed: 2, sort: 4 })

      expect(await hostAddFoodItem(hostForm(p, { need: 'vegetarian' }))).toEqual({ ok: true })
      expect(await itemsOf(p)).toEqual([
        { name: 'Ice', qty_needed: 2, covers: null },
        { name: 'Vegetarian option', qty_needed: 2, covers: 'vegetarian' },
      ])

      // Already on the list: no second one, and a readable reason.
      expect(await hostAddFoodItem(hostForm(p, { need: 'vegetarian' }))).toEqual({
        ok: false,
        error: 'Already on the list: Vegetarian option.',
      })
      expect(await itemsOf(p)).toHaveLength(2)
    })

    it('adds a health or belief need as one, never sized to how many ticked it', async () => {
      // The item is on the bring list every guest sees; "Kosher option ×1" at a
      // small party would all but name the guest, which the tick never agreed to.
      const p = await makeParty()
      await ticked(p, 'Sam', ['kosher', 'nut_allergy', 'halal'])
      await ticked(p, 'Jo', ['kosher', 'nut_allergy', 'halal'])
      await ticked(p, 'Bea', ['kosher'])
      for (const need of ['kosher', 'nut_allergy', 'halal']) {
        expect(await hostAddFoodItem(hostForm(p, { need }))).toEqual({ ok: true })
      }
      expect(await itemsOf(p)).toEqual([
        { name: 'Kosher option', qty_needed: 1, covers: 'kosher' },
        { name: 'Nut-free option', qty_needed: 1, covers: 'nut_allergy' },
        { name: 'Halal option', qty_needed: 1, covers: 'halal' },
      ])
    })

    it('refuses an unknown need, a need nobody ticked, and a full list', async () => {
      const p = await makeParty()
      await ticked(p, 'Sam', ['vegan'])
      expect(await hostAddFoodItem(hostForm(p, { need: 'carnivore' }))).toEqual({ ok: false, error: 'Invalid input' })
      expect(await hostAddFoodItem(hostForm(p, {}))).toEqual({ ok: false, error: 'Invalid input' })
      expect(await hostAddFoodItem(hostForm(p, { need: 'halal' }))).toEqual({
        ok: false,
        error: 'No guest coming has asked for that.',
      })
      expect(await itemsOf(p)).toEqual([])

      const full = await makeParty()
      await ticked(full, 'Sam', ['vegan'])
      await sb
        .from('items')
        .insert(Array.from({ length: MAX_ITEMS_PER_PARTY }, (_, i) => ({ party_id: full.id, name: `Thing ${i}`, qty_needed: 1, sort: i })))
      expect(await hostAddFoodItem(hostForm(full, { need: 'vegan' }))).toEqual({
        ok: false,
        error: 'This party has too many items already.',
      })
    })

    it('counts only its own party’s replies, and refuses a wrong host link', async () => {
      const a = await makeParty()
      const b = await makeParty()
      await ticked(a, 'Sam', ['dairy_free'])
      await ticked(b, 'Jo', ['dairy_free'])
      await ticked(b, 'Bea', ['dairy_free'])
      // B's link against A's slug is no capability at all.
      expect((await hostAddFoodItem(form({ slug: a.slug, host_token: b.hostToken, need: 'dairy_free' }))).ok).toBe(false)
      expect(await itemsOf(a)).toEqual([])

      expect(await hostAddFoodItem(hostForm(a, { need: 'dairy_free' }))).toEqual({ ok: true })
      expect(await itemsOf(a)).toEqual([{ name: 'Dairy-free option', qty_needed: 1, covers: 'dairy_free' }])
      expect(await itemsOf(b)).toEqual([])
    })

    it('through the app route: the same op, an exact key list', async () => {
      const p = await makeParty()
      await ticked(p, 'Sam', ['no_alcohol'])
      const call = (body: unknown, token = p.hostToken) =>
        foodRoute(
          request(`/api/app/v1/parties/${p.slug}/host/items/food`, { body, headers: { 'x-host-token': token } }),
          slugCtx(p.slug),
        )
      const extra = await call({ need: 'no_alcohol', qty_needed: '9' })
      expect(extra.status).toBe(400)
      const bad = await call({ need: 'meat' })
      expect(bad.status).toBe(400)
      expect((await bad.json()).message).toBe('Invalid input')

      const ok = await call({ need: 'no_alcohol' })
      expect(ok.status).toBe(200)
      expect(await ok.json()).toEqual({ ok: true })
      expect(await itemsOf(p)).toEqual([{ name: 'Alcohol-free drinks', qty_needed: 1, covers: 'no_alcohol' }])

      const again = await call({ need: 'no_alcohol' })
      expect(again.status).toBe(400)
      expect((await again.json()).message).toBe('Already on the list: Alcohol-free drinks.')
    })
  })
})
