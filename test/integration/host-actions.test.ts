import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { png } from '../helpers/images'
import { folderNames, uploadMarkedSet } from '../helpers/image-set'

// Characterisation tests for the host server actions (src/actions/host.ts): what each one writes, what it refuses, and that
// a client-supplied row id never reaches another party. They pin the behaviour the
// ops in src/lib/ops/host.ts must keep, and run against the real local Supabase;
// they self-skip without the secret key.
//
// The actions read cookies (the session branch of hostGuard), so next/headers is a
// per-test cookie jar: an input to the action, nothing it decides.

const h = vi.hoisted(() => ({ jar: new Map<string, string>() }))

vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))

import {
  hostEditDetails,
  hostAddItem,
  hostSetItemIcon,
  hostRemoveItem,
  hostSetPayment,
  hostSetGuestList,
  hostSetRemindNextYear,
  postAnnouncement,
  deleteAnnouncement,
  hostDeleteClaim,
  hostReassignClaim,
  hostDeleteSong,
  hostSetCover,
  hostRemoveCover,
  hostDeleteRsvp,
  hostDeleteParty,
  hostDeletePhoto,
  hostRemoveGuest,
  hostSetItemQty,
  hostApplyEnough,
  hostKeepAsIs,
  hostSetPassOn,
  hostSetShowOnPrevious,
  hostHideNextParty,
} from '@/actions/host'
import { setCover } from '@/lib/ops/host'
import { createSession } from '@/lib/host-auth'
import { guessItemIcon, ITEM_ICON_KEYS } from '@/lib/item-icons'
import { MAX_ANNOUNCEMENTS_PER_PARTY } from '@/lib/limits'
import { MAX_ITEMS_PER_PARTY, PAYMENT_LINK_HINT } from '@/lib/validation'
import { bucketPathFromUrl, COVER_BUCKET, PHOTO_BUCKET } from '@/lib/storage'
import { imageObjectPaths } from '@/lib/image-variants'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

interface Party {
  id: string
  slug: string
  hostToken: string
}

async function makeHost(): Promise<string> {
  const { data, error } = await sb.from('hosts').insert({ email: `host-${rnd()}@example.com` }).select('id').single()
  if (error) throw new Error(error.message)
  return data.id as string
}

async function makeParty(fields: Record<string, unknown> = {}): Promise<Party> {
  const slug = 'it' + rnd(8)
  const hostToken = 'h' + rnd(24)
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: hostToken, title: 'Host Actions Party', ...fields })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, slug, hostToken }
}

// The host-link door: slug + host_token in the form, as the dashboard posts them.
function form(p: Pick<Party, 'slug' | 'hostToken'>, fields: Record<string, string | Blob> = {}): FormData {
  const fd = new FormData()
  fd.set('slug', p.slug)
  fd.set('host_token', p.hostToken)
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}

const partyRow = async (id: string) => (await sb.from('parties').select('*').eq('id', id).single()).data!

async function makeItem(partyId: string, name = 'Ice', sort = 0): Promise<string> {
  const { data, error } = await sb
    .from('items')
    .insert({ party_id: partyId, name, qty_needed: 2, sort })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return data.id as string
}

async function makeChild(table: 'claims' | 'songs' | 'rsvps' | 'photos', row: Record<string, unknown>): Promise<string> {
  const { data, error } = await sb.from(table).insert(row).select('id').single()
  if (error) throw new Error(`${table}: ${error.message}`)
  return data.id as string
}

const exists = async (table: string, id: string) =>
  ((await sb.from(table).select('id').eq('id', id).maybeSingle()).data ?? null) !== null

const eventsFor = async (partyId: string, name: string) =>
  ((await sb.from('events').select('props').eq('party_id', partyId).eq('name', name)).data ?? []) as {
    props: Record<string, unknown>
  }[]


async function coverObjects(partyId: string): Promise<string[]> {
  const { data } = await sb.storage.from(COVER_BUCKET).list(partyId)
  return (data ?? []).map((o) => o.name)
}

dbDescribe('host actions', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  beforeEach(() => h.jar.clear())

  describe('the guard', () => {
    it('refuses a wrong host link and writes nothing', async () => {
      const p = await makeParty()
      const res = await hostSetGuestList(form({ slug: p.slug, hostToken: 'h' + rnd(24) }, { guest_list_visible: 'false' }))
      expect(res).toEqual({ ok: false, error: 'forbidden' })
      expect((await partyRow(p.id)).guest_list_visible).toBe(true)
    })

    it("accepts the signed-in owner's session when no link is sent", async () => {
      const owner = await makeHost()
      const p = await makeParty({ owner_id: owner })
      h.jar.set('yp_session', await createSession(owner))
      expect(await hostSetGuestList(form({ slug: p.slug, hostToken: '' }, { guest_list_visible: 'false' }))).toEqual({
        ok: true,
      })
      expect((await partyRow(p.id)).guest_list_visible).toBe(false)
    })

    it("refuses another account's session, and never rescues a wrong link with the owner's", async () => {
      const owner = await makeHost()
      const stranger = await makeHost()
      const p = await makeParty({ owner_id: owner })
      h.jar.set('yp_session', await createSession(stranger))
      expect(await hostSetGuestList(form({ slug: p.slug, hostToken: '' }, { guest_list_visible: 'false' }))).toEqual({
        ok: false,
        error: 'forbidden',
      })
      h.jar.set('yp_session', await createSession(owner))
      const wrongLink = form({ slug: p.slug, hostToken: 'h' + rnd(24) }, { guest_list_visible: 'false' })
      expect(await hostSetGuestList(wrongLink)).toEqual({ ok: false, error: 'forbidden' })
      expect((await partyRow(p.id)).guest_list_visible).toBe(true)
    })
  })

  describe('party settings', () => {
    it('edits the details, reading the time as UK wall-clock and clearing a blank host name', async () => {
      const p = await makeParty({ host_name: 'Old Name' })
      const res = await hostEditDetails(
        form(p, {
          title: 'Summer BBQ',
          host_name: '',
          starts_at: '2026-07-01T19:00',
          location_text: 'The garden',
          headcount_est: '25',
          vibe: 'Relaxed',
        }),
      )
      expect(res).toEqual({ ok: true })
      const row = await partyRow(p.id)
      expect(row.title).toBe('Summer BBQ')
      expect(row.host_name).toBeNull()
      expect(new Date(row.starts_at).toISOString()).toBe('2026-07-01T18:00:00.000Z') // BST
      expect(row.location_text).toBe('The garden')
      expect(row.headcount_est).toBe(25)
      expect(row.vibe).toBe('Relaxed')
    })

    it('changing the time zone keeps the typed time and moves the real moment; no zone posted keeps the saved one', async () => {
      const p = await makeParty({ time_zone: 'Europe/Madrid', starts_at: '2026-07-04T17:00:00Z' }) // 19:00 CEST
      // The same typed 19:00, now in New York: the moment moves, the time label stays.
      expect(
        await hostEditDetails(form(p, { title: 'Moved', starts_at: '2026-07-04T19:00', time_zone: 'America/New_York' })),
      ).toEqual({ ok: true })
      let row = await partyRow(p.id)
      expect(row.time_zone).toBe('America/New_York')
      expect(new Date(row.starts_at).toISOString()).toBe('2026-07-04T23:00:00.000Z')
      // No zone posted: the saved zone reads the typed time.
      await hostEditDetails(form(p, { title: 'Again', starts_at: '2026-07-05T20:00' }))
      row = await partyRow(p.id)
      expect(row.time_zone).toBe('America/New_York')
      expect(new Date(row.starts_at).toISOString()).toBe('2026-07-06T00:00:00.000Z')
      // A zone that is not real is read as absent: the saved one stays.
      await hostEditDetails(form(p, { title: 'Bad', starts_at: '2026-07-05T20:00', time_zone: 'Mars/Base' }))
      expect((await partyRow(p.id)).time_zone).toBe('America/New_York')
    })

    it('a zone change moves the dates offered for a vote the same way, keeping their votes', async () => {
      const p = await makeParty({ time_zone: 'Europe/London', starts_at: null })
      const at = new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10)
      const { data: opt } = await sb
        .from('date_options')
        .insert({ party_id: p.id, starts_at: `${at}T18:00:00Z` })
        .select('id')
        .single() // 19:00 BST or 18:00 GMT, whichever applies
      await hostEditDetails(form(p, { title: 'Vote', starts_at: '', time_zone: 'Asia/Kolkata' }))
      const { data } = await sb.from('date_options').select('id, starts_at').eq('party_id', p.id)
      expect(data).toHaveLength(1)
      expect(data![0].id).toBe(opt!.id)
      expect((await partyRow(p.id)).starts_at).toBeNull() // an open vote stays open
      // Same typed wall time, new zone. London is GMT on that day (a December date), so 18:00
      // there is 18:00 in Kolkata, 12:30Z.
      const day = new Date(`${at}T12:00:00Z`).getUTCMonth()
      const london = new Date(`${at}T18:00:00Z`)
      const offsetHours = (day >= 3 && day <= 8 ? 1 : 0) // BST months
      const wallLondon = new Date(london.getTime() + offsetHours * 3600_000)
      expect(new Date(data![0].starts_at).toISOString()).toBe(
        new Date(wallLondon.getTime() - 5.5 * 3600_000).toISOString(),
      )
    })

    it('a zone change saves when offered dates an hour apart land on each other\'s old moments', async () => {
      // 1pm and 2pm in Madrid, moved to London: 1pm London is the old 2pm Madrid
      // moment. The update moves both rows in one statement, so the unique check must
      // wait for the end of it (0046).
      const p = await makeParty({ time_zone: 'Europe/Madrid', starts_at: null })
      const day = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)
      const madridOffset = new Date(`${day}T12:00:00Z`).toLocaleString('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hour12: false }) === '14' ? 2 : 1
      const at = (h: number) => new Date(Date.parse(`${day}T${String(h).padStart(2, '0')}:00:00Z`) - madridOffset * 3600_000).toISOString()
      const { error } = await sb.from('date_options').insert([
        { party_id: p.id, starts_at: at(13) },
        { party_id: p.id, starts_at: at(14) },
      ])
      expect(error).toBeNull()
      expect(await hostEditDetails(form(p, { title: 'Vote', starts_at: '', time_zone: 'Europe/London' }))).toEqual({ ok: true })
      expect((await partyRow(p.id)).time_zone).toBe('Europe/London')
      const { data } = await sb.from('date_options').select('starts_at').eq('party_id', p.id).order('starts_at')
      const hours = data!.map((r) => new Date(r.starts_at).toLocaleString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hour12: false }))
      expect(hours).toEqual(['13', '14'])
    })

    it('a zone change is refused, and changes nothing, when the zone is no longer the one read (a racing save)', async () => {
      const p = await makeParty({ time_zone: 'Europe/London', starts_at: '2030-06-01T18:00:00Z' })
      const at = '2030-07-01T10:00:00Z'
      await sb.from('date_options').insert({ party_id: p.id, starts_at: at })
      // Another save already moved the party to Madrid.
      expect((await sb.rpc('set_party_time_zone', { p_party_id: p.id, p_from: 'Europe/London', p_to: 'Europe/Madrid' })).data).toBe(true)
      const after = await partyRow(p.id)
      const { data: moved } = await sb.from('date_options').select('starts_at').eq('party_id', p.id)
      // This one still thinks London: it converts nothing a second time.
      expect((await sb.rpc('set_party_time_zone', { p_party_id: p.id, p_from: 'Europe/London', p_to: 'Europe/Madrid' })).data).toBe(false)
      expect((await partyRow(p.id)).starts_at).toBe(after.starts_at)
      expect((await sb.from('date_options').select('starts_at').eq('party_id', p.id)).data).toEqual(moved)
      // Moved once, by the offset difference: 19:00 London wall (BST) is 19:00 in Madrid (CEST, two hours
      // ahead of UTC), so 18:00Z became 17:00Z.
      expect(new Date(after.starts_at).toISOString()).toBe('2030-06-01T17:00:00.000Z')
      // Posting the zone the party already has changes nothing.
      expect(await hostEditDetails(form(p, { title: 'Raced', time_zone: 'Europe/Madrid' }))).toEqual({ ok: true })
    })

    it('refuses a blank title', async () => {
      const p = await makeParty()
      const res = await hostEditDetails(form(p, { title: '  ' }))
      expect(res.ok).toBe(false)
      expect((await partyRow(p.id)).title).toBe('Host Actions Party')
    })

    it('saves the payment link and total, clears them when blank, and refuses bad ones', async () => {
      const p = await makeParty()
      expect(await hostSetPayment(form(p, { payment_url: 'https://monzo.me/someone', cost_total: '40.50' }))).toEqual({
        ok: true,
      })
      let row = await partyRow(p.id)
      expect(row.payment_url).toBe('https://monzo.me/someone')
      expect(row.cost_total_pence).toBe(4050)

      expect(await hostSetPayment(form(p, { payment_url: 'https://evil.example/pay', cost_total: '40' }))).toEqual({
        ok: false,
        error: `Link rejected. Use ${PAYMENT_LINK_HINT}.`,
      })
      expect(await hostSetPayment(form(p, { cost_total: 'forty' }))).toEqual({
        ok: false,
        error: 'Enter the total as a number, e.g. 40 or 40.50.',
      })
      row = await partyRow(p.id)
      expect(row.cost_total_pence).toBe(4050)

      expect(await hostSetPayment(form(p, { payment_url: '', cost_total: '' }))).toEqual({ ok: true })
      row = await partyRow(p.id)
      expect(row.payment_url).toBeNull()
      expect(row.cost_total_pence).toBeNull()
    })

    it("turns the guest list off only on an explicit 'false'-or-missing, and on with 'true'", async () => {
      const p = await makeParty()
      expect(await hostSetGuestList(form(p))).toEqual({ ok: true })
      expect((await partyRow(p.id)).guest_list_visible).toBe(false)
      expect(await hostSetGuestList(form(p, { guest_list_visible: 'true' }))).toEqual({ ok: true })
      expect((await partyRow(p.id)).guest_list_visible).toBe(true)
    })

    it('lets the signed-in owner switch remind-next-year on', async () => {
      const owner = await makeHost()
      const p = await makeParty({ owner_id: owner, starts_at: new Date().toISOString() })
      h.jar.set('yp_session', await createSession(owner))
      expect(await hostSetRemindNextYear(form(p, { remind_next_year: 'true' }))).toEqual({ ok: true })
      expect((await partyRow(p.id)).remind_next_year).toBe(true)
    })

    it("refuses remind-next-year for a signed-in host who isn't the owner", async () => {
      const owner = await makeHost()
      const p = await makeParty({ owner_id: owner, starts_at: new Date().toISOString() })
      h.jar.set('yp_session', await createSession(await makeHost()))
      expect(await hostSetRemindNextYear(form(p, { remind_next_year: 'true' }))).toEqual({
        ok: false,
        error: 'Only the account this party is saved to can set this, and it needs a date.',
      })
      expect((await partyRow(p.id)).remind_next_year).toBe(false)
    })
  })

  describe('the bring list', () => {
    it("adds items at the end, logging whether the host took the icon guess", async () => {
      const p = await makeParty()
      await makeItem(p.id, 'Crisps', 4)
      expect(await hostAddItem(form(p, { name: 'Ice', qty_needed: '3' }))).toEqual({ ok: true })
      const other = ITEM_ICON_KEYS.find((k) => k !== guessItemIcon('Charcoal'))!
      expect(await hostAddItem(form(p, { name: 'Charcoal', qty_needed: '1', icon: other }))).toEqual({ ok: true })

      const { data: items } = await sb.from('items').select('name, qty_needed, sort, icon').eq('party_id', p.id).order('sort')
      expect(items).toEqual([
        { name: 'Crisps', qty_needed: 2, sort: 4, icon: null },
        { name: 'Ice', qty_needed: 3, sort: 5, icon: null },
        { name: 'Charcoal', qty_needed: 1, sort: 6, icon: other },
      ])
      const props = (await eventsFor(p.id, 'item_icon_set')).map((e) => e.props)
      expect(props).toEqual(
        expect.arrayContaining([
          { source: 'add', key: guessItemIcon('Ice'), matched_guess: true },
          { source: 'add', key: other, matched_guess: false },
        ]),
      )
      expect(props).toHaveLength(2)
    })

    it('refuses an item past the per-party cap', async () => {
      const p = await makeParty()
      const rows = Array.from({ length: 100 }, (_, i) => ({ party_id: p.id, name: `Item ${i}`, qty_needed: 1, sort: i }))
      const { error } = await sb.from('items').insert(rows)
      if (error) throw new Error(error.message)
      expect(await hostAddItem(form(p, { name: 'One more', qty_needed: '1' }))).toEqual({
        ok: false,
        error: 'This party has too many items already.',
      })
    })

    it("sets and clears an item's icon, logging only a set, and never touches another party's item", async () => {
      const p = await makeParty()
      const item = await makeItem(p.id, 'Ice')
      const key = ITEM_ICON_KEYS.find((k) => k !== guessItemIcon('Ice'))!
      expect(await hostSetItemIcon(form(p, { item_id: item, icon: key }))).toEqual({ ok: true })
      expect((await sb.from('items').select('icon').eq('id', item).single()).data!.icon).toBe(key)
      expect(await hostSetItemIcon(form(p, { item_id: item }))).toEqual({ ok: true })
      expect((await sb.from('items').select('icon').eq('id', item).single()).data!.icon).toBeNull()
      expect((await eventsFor(p.id, 'item_icon_set')).map((e) => e.props)).toEqual([
        { source: 'row', key, matched_guess: false },
      ])

      const theirs = await makeParty()
      const theirItem = await makeItem(theirs.id, 'Cake')
      expect(await hostSetItemIcon(form(p, { item_id: theirItem, icon: 'cake' }))).toEqual({
        ok: false,
        error: 'Item not found',
      })
      expect((await sb.from('items').select('icon').eq('id', theirItem).single()).data!.icon).toBeNull()
    })

    it("removes its own item, never another party's", async () => {
      const p = await makeParty()
      const mine = await makeItem(p.id)
      const theirs = await makeItem((await makeParty()).id)
      expect(await hostRemoveItem(form(p, { item_id: mine }))).toEqual({ ok: true })
      expect(await exists('items', mine)).toBe(false)
      expect(await hostRemoveItem(form(p, { item_id: theirs }))).toEqual({ ok: true }) // matches nothing
      expect(await exists('items', theirs)).toBe(true)
      expect(await hostRemoveItem(form(p))).toEqual({ ok: false, error: 'Invalid input' })
    })

  })

  // "Have we got enough?": the host edits an amount, applies the proposal for who's
  // coming, or keeps the list as it is.
  describe('have we got enough', () => {
    const itemRow = async (id: string) =>
      (await sb.from('items').select('qty_needed, per_guests').eq('id', id).single()).data as {
        qty_needed: number
        per_guests: number | null
      }
    async function ruled(partyId: string, name: string, qty: number, perGuests: number | null, sort = 0) {
      const { data, error } = await sb
        .from('items')
        .insert({ party_id: partyId, name, qty_needed: qty, per_guests: perGuests, sort })
        .select('id')
        .single()
      if (error) throw new Error(error.message)
      return data.id as string
    }
    const going = (partyId: string, size: number, status = 'yes') =>
      makeChild('rsvps', { party_id: partyId, guest_token: 'g' + rnd(20), guest_name: 'Guest ' + rnd(4), status, party_size: size })
    const claim = (partyId: string, itemId: string, qty: number) =>
      makeChild('claims', { party_id: partyId, item_id: itemId, guest_token: 'g' + rnd(20), guest_name: 'Sam', qty })

    it('adds an item with a rule, and refuses a bad rule', async () => {
      const p = await makeParty()
      expect(await hostAddItem(form(p, { name: 'Burgers', qty_needed: '4', per_guests: '1' }))).toEqual({ ok: true })
      const { data } = await sb.from('items').select('name, qty_needed, per_guests').eq('party_id', p.id)
      expect(data).toEqual([{ name: 'Burgers', qty_needed: 4, per_guests: 1 }])
      const bad = await hostAddItem(form(p, { name: 'Ice', qty_needed: '1', per_guests: '0' }))
      expect(bad).toEqual({ ok: false, error: 'Enter the rule as a number of guests, from 1 to 1000' })
    })

    it('edits an amount, keeping the rule unless told, and never below what is claimed', async () => {
      const p = await makeParty()
      const id = await ruled(p.id, 'Burgers', 10, 1)
      expect(await hostSetItemQty(form(p, { item_id: id, qty_needed: '12' }))).toEqual({ ok: true })
      expect(await itemRow(id)).toEqual({ qty_needed: 12, per_guests: 1 })
      expect(await hostSetItemQty(form(p, { item_id: id, qty_needed: '12', per_guests: '4' }))).toEqual({ ok: true })
      expect((await itemRow(id)).per_guests).toBe(4)
      expect(await hostSetItemQty(form(p, { item_id: id, qty_needed: '12', per_guests: 'none' }))).toEqual({ ok: true })
      expect((await itemRow(id)).per_guests).toBeNull()

      await claim(p.id, id, 5)
      const res = await hostSetItemQty(form(p, { item_id: id, qty_needed: '2' }))
      expect(res).toEqual({ ok: true, notice: 'Guests have already said they’ll bring 5, so it’s set to 5.' })
      expect((await itemRow(id)).qty_needed).toBe(5)
    })

    it("refuses another party's item, a malformed id and a bad amount", async () => {
      const p = await makeParty()
      const theirs = await makeParty()
      const theirItem = await ruled(theirs.id, 'Cake', 3, null)
      expect(await hostSetItemQty(form(p, { item_id: theirItem, qty_needed: '9' }))).toEqual({
        ok: false,
        error: 'Item not found',
      })
      expect(await itemRow(theirItem)).toEqual({ qty_needed: 3, per_guests: null })
      expect(await hostSetItemQty(form(p, { item_id: 'nope', qty_needed: '9' }))).toEqual({ ok: false, error: 'Invalid input' })
      const mine = await ruled(p.id, 'Ice', 2, 10)
      expect(await hostSetItemQty(form(p, { item_id: mine, qty_needed: '-1' }))).toEqual({
        ok: false,
        error: 'Enter how many are needed',
      })
    })

    it("applies the proposal for who's coming, recomputed on the server, and is idempotent", async () => {
      const p = await makeParty({ headcount_est: 2 }) // fewer than are coming: sized to who's coming
      await going(p.id, 3) // 3 incl. plus-ones
      await going(p.id, 1)
      await going(p.id, 5, 'maybe') // maybes don't count
      const burgers = await ruled(p.id, 'Burgers', 10, 1, 0)
      const ice = await ruled(p.id, 'Ice', 1, 2, 1)
      const cake = await ruled(p.id, 'Cake', 1, null, 2)
      const claimedBurgers = await ruled(p.id, 'Buns', 10, 1, 3)
      await claim(p.id, claimedBurgers, 6) // floors at 6, not 4

      // Client numbers are ignored: only the server's own reading counts.
      const res = await hostApplyEnough(form(p, { qty_needed: '999', item_ids: burgers }))
      expect(res).toEqual({ ok: true, notice: 'Updated 3 items ✓' })
      expect(await itemRow(burgers)).toEqual({ qty_needed: 4, per_guests: 1 })
      expect(await itemRow(ice)).toEqual({ qty_needed: 2, per_guests: 2 })
      expect(await itemRow(cake)).toEqual({ qty_needed: 1, per_guests: null })
      expect((await itemRow(claimedBurgers)).qty_needed).toBe(6)

      // Running it again changes nothing.
      expect(await hostApplyEnough(form(p))).toEqual({ ok: true, notice: 'The list already matches who’s coming.' })
      expect((await itemRow(burgers)).qty_needed).toBe(4)
      expect((await itemRow(claimedBurgers)).qty_needed).toBe(6)
    })

    // A template list is sized to the rough headcount at birth: the first replies
    // must not cut it down, and with no estimate only increases are applied.
    it('sizes to the rough headcount while it is larger, and with none never cuts', async () => {
      const est = await makeParty({ headcount_est: 30 })
      await going(est.id, 1)
      const burgers = await ruled(est.id, 'Burgers', 30, 1, 0)
      const charcoal = await ruled(est.id, 'Charcoal', 1, 10, 1)
      expect(await hostApplyEnough(form(est))).toEqual({ ok: true, notice: 'Updated 1 item ✓' })
      expect((await itemRow(burgers)).qty_needed).toBe(30)
      expect((await itemRow(charcoal)).qty_needed).toBe(3)

      const none = await makeParty()
      await going(none.id, 4)
      const cups = await ruled(none.id, 'Cups', 20, 1, 0)
      const ice = await ruled(none.id, 'Ice', 1, 2, 1)
      expect(await hostApplyEnough(form(none))).toEqual({ ok: true, notice: 'Updated 1 item ✓' })
      expect((await itemRow(cups)).qty_needed).toBe(20)
      expect((await itemRow(ice)).qty_needed).toBe(2)
    })

    it("never touches another party's items", async () => {
      const p = await makeParty()
      await going(p.id, 4)
      const theirs = await makeParty()
      await going(theirs.id, 20)
      const theirItem = await ruled(theirs.id, 'Burgers', 10, 1)
      await hostApplyEnough(form(p))
      expect((await itemRow(theirItem)).qty_needed).toBe(10)
    })

    it('keeps the listed items as they are by clearing their rule, scoped to the party', async () => {
      const p = await makeParty()
      const a = await ruled(p.id, 'Burgers', 10, 1, 0)
      const b = await ruled(p.id, 'Ice', 2, 10, 1)
      const c = await ruled(p.id, 'Cups', 2, 1, 2)
      const theirs = await makeParty()
      const theirItem = await ruled(theirs.id, 'Burgers', 10, 1)
      expect(await hostKeepAsIs(form(p, { item_ids: `${a},${b},${theirItem}` }))).toEqual({ ok: true })
      expect(await itemRow(a)).toEqual({ qty_needed: 10, per_guests: null })
      expect(await itemRow(b)).toEqual({ qty_needed: 2, per_guests: null })
      expect((await itemRow(c)).per_guests).toBe(1)
      expect((await itemRow(theirItem)).per_guests).toBe(1)

      // More ids than a party can have items: refused before any query is built.
      const tooMany = Array.from({ length: MAX_ITEMS_PER_PARTY + 1 }, () => crypto.randomUUID()).join(',')
      for (const item_ids of ['', 'nope', `${a},nope`, tooMany]) {
        expect(await hostKeepAsIs(form(p, { item_ids }))).toEqual({ ok: false, error: 'Invalid input' })
      }
    })

    it('refuses all three without the capability', async () => {
      const p = await makeParty()
      const id = await ruled(p.id, 'Burgers', 10, 1)
      await going(p.id, 3)
      const wrong = { slug: p.slug, hostToken: 'h' + rnd(24) }
      for (const res of [
        await hostSetItemQty(form(wrong, { item_id: id, qty_needed: '1' })),
        await hostApplyEnough(form(wrong)),
        await hostKeepAsIs(form(wrong, { item_ids: id })),
      ]) {
        expect(res).toEqual({ ok: false, error: 'forbidden' })
      }
      expect(await itemRow(id)).toEqual({ qty_needed: 10, per_guests: 1 })
    })
  })

  describe('announcements', () => {
    it('posts one without emailing when the box is unticked, and deletes only its own', async () => {
      const p = await makeParty()
      expect(await postAnnouncement(form(p, { body: 'Bring a jumper' }))).toEqual({ ok: true })
      const { data: rows } = await sb.from('announcements').select('id, body').eq('party_id', p.id)
      expect(rows).toEqual([{ id: expect.any(String), body: 'Bring a jumper' }])
      const sends = await sb.from('email_sends').select('id').eq('party_id', p.id)
      expect(sends.data).toEqual([])

      const theirs = await makeParty()
      await postAnnouncement(form(theirs, { body: 'Theirs' }))
      const theirId = (await sb.from('announcements').select('id').eq('party_id', theirs.id).single()).data!.id
      expect(await deleteAnnouncement(form(p, { announcement_id: theirId }))).toEqual({ ok: true }) // matches nothing
      expect(await exists('announcements', theirId)).toBe(true)

      expect(await deleteAnnouncement(form(p, { announcement_id: rows![0].id }))).toEqual({ ok: true })
      expect(await exists('announcements', rows![0].id)).toBe(false)
      expect(await deleteAnnouncement(form(p, { announcement_id: 'nope' }))).toEqual({ ok: false, error: 'Invalid input' })
    })

    it('emails the confirmed guests when the box is ticked, claiming each send first', async () => {
      const p = await makeParty()
      const rsvp = await makeChild('rsvps', {
        party_id: p.id,
        guest_token: 'g' + rnd(),
        guest_name: 'Sam',
        status: 'yes',
        reminder_email: `guest-${rnd()}@example.com`,
        reminder_email_confirmed_at: new Date().toISOString(),
      })
      // Unconfirmed: never mailed.
      await makeChild('rsvps', {
        party_id: p.id,
        guest_token: 'g' + rnd(),
        guest_name: 'Jo',
        status: 'yes',
        reminder_email: `guest-${rnd()}@example.com`,
      })
      // Only a ticked box ('on') sends: no other value may mean "email them".
      expect(await postAnnouncement(form(p, { body: 'Not mailed', email_guests: 'false' }))).toEqual({ ok: true })
      expect((await sb.from('email_sends').select('id').eq('party_id', p.id)).data).toEqual([])

      // The host is told how many were emailed (both dashboards show an op's notice).
      expect(await postAnnouncement(form(p, { body: 'Doors at 7', email_guests: 'on' }))).toEqual({
        ok: true,
        notice: 'Update posted and emailed to 1 guest ✓',
      })
      const { data: sends } = await sb.from('email_sends').select('kind, rsvp_id').eq('party_id', p.id)
      expect(sends).toEqual([{ kind: 'announcement', rsvp_id: rsvp }])
    })

    it('refuses a blank update and one past the per-party cap', async () => {
      const p = await makeParty()
      // formObject maps '' to undefined, so zod's "required" message wins over min(1)'s.
      expect((await postAnnouncement(form(p, { body: '' }))).ok).toBe(false)
      const rows = Array.from({ length: MAX_ANNOUNCEMENTS_PER_PARTY }, (_, i) => ({ party_id: p.id, body: `Update ${i}` }))
      const { error } = await sb.from('announcements').insert(rows)
      if (error) throw new Error(error.message)
      expect(await postAnnouncement(form(p, { body: 'One more' }))).toEqual({
        ok: false,
        error: 'This party has reached its announcement limit. Delete an old one first.',
      })
    })
  })

  describe('guest rows', () => {
    it("deletes and reassigns its own claims, never another party's", async () => {
      const p = await makeParty()
      const item = await makeItem(p.id)
      const claim = await makeChild('claims', { party_id: p.id, item_id: item, qty: 1, guest_name: 'Sam', guest_token: 'g' + rnd() })
      const theirs = await makeParty()
      const theirClaim = await makeChild('claims', {
        party_id: theirs.id,
        item_id: await makeItem(theirs.id),
        qty: 1,
        guest_name: 'Jo',
        guest_token: 'g' + rnd(),
      })

      expect(await hostReassignClaim(form(p, { claim_id: claim, guest_name: '  Alex  ' }))).toEqual({ ok: true })
      expect((await sb.from('claims').select('guest_name').eq('id', claim).single()).data!.guest_name).toBe('Alex')
      expect(await hostReassignClaim(form(p, { claim_id: theirClaim, guest_name: 'Alex' }))).toEqual({ ok: true })
      expect((await sb.from('claims').select('guest_name').eq('id', theirClaim).single()).data!.guest_name).toBe('Jo')
      expect(await hostReassignClaim(form(p, { claim_id: claim, guest_name: ' ' }))).toEqual({
        ok: false,
        error: 'Pick a claim and a name',
      })
      // The same name rules as a guest's own claim: the 60-char cap and storability.
      expect((await hostReassignClaim(form(p, { claim_id: claim, guest_name: 'x'.repeat(61) }))).ok).toBe(false)
      expect((await hostReassignClaim(form(p, { claim_id: claim, guest_name: 'Sam\u0000' }))).ok).toBe(false)
      expect((await sb.from('claims').select('guest_name').eq('id', claim).single()).data!.guest_name).toBe('Alex')

      // The RPC reports "not found" for another party's claim, but the action doesn't
      // read its result: nothing is deleted either way.
      expect(await hostDeleteClaim(form(p, { claim_id: theirClaim }))).toEqual({ ok: true })
      expect(await exists('claims', theirClaim)).toBe(true)
      expect(await hostDeleteClaim(form(p, { claim_id: claim }))).toEqual({ ok: true })
      expect(await exists('claims', claim)).toBe(false)
      expect(await hostDeleteClaim(form(p))).toEqual({ ok: false, error: 'Invalid input' })
    })

    // Reassigning moves ownership with the name: the claim becomes that guest's (the
    // token of their RSVP on this party), or nobody's when no guest of that name has
    // RSVPed — never the original guest's, who would otherwise still see it as
    // "yours" and be able to unclaim it, while the roster shows it under the new name.
    it('reassigning a claim hands it to the named guest, or to nobody', async () => {
      const p = await makeParty()
      const item = await makeItem(p.id)
      const samToken = 'g' + rnd()
      const alexToken = 'g' + rnd()
      await makeChild('rsvps', { party_id: p.id, guest_token: alexToken, guest_name: 'Alex', status: 'yes', party_size: 1 })
      const claim = await makeChild('claims', { party_id: p.id, item_id: item, qty: 1, guest_name: 'Sam', guest_token: samToken })
      const tokenOf = async () => (await sb.from('claims').select('guest_token').eq('id', claim).single()).data!.guest_token as string

      expect(await hostReassignClaim(form(p, { claim_id: claim, guest_name: 'Alex' }))).toEqual({ ok: true })
      expect(await tokenOf()).toBe(alexToken)
      expect(await hostReassignClaim(form(p, { claim_id: claim, guest_name: 'Jo' }))).toEqual({ ok: true })
      const jo = await tokenOf()
      expect(jo).not.toBe(samToken)
      expect(jo).not.toBe(alexToken)
    })

    // Two guests who replied under one name (two tokens) make the name ambiguous: the
    // host can't tell which Sam is meant, so nothing moves.
    it('refuses to reassign a claim to a name two guests have replied under', async () => {
      const p = await makeParty()
      const item = await makeItem(p.id)
      const claimantToken = 'g' + rnd()
      await makeChild('rsvps', { party_id: p.id, guest_token: 'g' + rnd(), guest_name: 'Sam', status: 'yes', party_size: 1 })
      await makeChild('rsvps', { party_id: p.id, guest_token: 'g' + rnd(), guest_name: 'Sam', status: 'yes', party_size: 1 })
      const claim = await makeChild('claims', { party_id: p.id, item_id: item, qty: 1, guest_name: 'Jo', guest_token: claimantToken })

      expect(await hostReassignClaim(form(p, { claim_id: claim, guest_name: 'Sam' }))).toEqual({
        ok: false,
        error: 'Two guests have replied as \u201cSam\u201d. Ask one of them to change their name, then try again.',
      })
      const row = (await sb.from('claims').select('guest_name, guest_token').eq('id', claim).single()).data!
      expect(row).toEqual({ guest_name: 'Jo', guest_token: claimantToken })
    })

    it("deletes its own songs and RSVPs, never another party's", async () => {
      const p = await makeParty()
      const theirs = await makeParty()
      const song = await makeChild('songs', { party_id: p.id, title: 'Song', guest_token: 'g' + rnd() })
      const theirSong = await makeChild('songs', { party_id: theirs.id, title: 'Theirs', guest_token: 'g' + rnd() })
      const rsvp = await makeChild('rsvps', { party_id: p.id, guest_token: 'g' + rnd(), guest_name: 'Sam', status: 'yes' })
      const theirRsvp = await makeChild('rsvps', { party_id: theirs.id, guest_token: 'g' + rnd(), guest_name: 'Jo', status: 'yes' })

      expect(await hostDeleteSong(form(p, { song_id: theirSong }))).toEqual({ ok: true })
      expect(await hostDeleteRsvp(form(p, { rsvp_id: theirRsvp }))).toEqual({ ok: true })
      expect(await exists('songs', theirSong)).toBe(true)
      expect(await exists('rsvps', theirRsvp)).toBe(true)

      expect(await hostDeleteSong(form(p, { song_id: song }))).toEqual({ ok: true })
      expect(await hostDeleteRsvp(form(p, { rsvp_id: rsvp }))).toEqual({ ok: true })
      expect(await exists('songs', song)).toBe(false)
      expect(await exists('rsvps', rsvp)).toBe(false)
      expect(await hostDeleteSong(form(p))).toEqual({ ok: false, error: 'Invalid input' })
      expect(await hostDeleteRsvp(form(p))).toEqual({ ok: false, error: 'Invalid input' })
    })

    it("deletes any photo on its party, file first, and never another party's", async () => {
      const p = await makeParty()
      const path = `${p.id}/${rnd()}.jpg`
      const up = await sb.storage.from(PHOTO_BUCKET).upload(path, Buffer.from('x'), { contentType: 'image/jpeg' })
      if (up.error) throw new Error(up.error.message)
      const url = sb.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl
      const photo = await makeChild('photos', { party_id: p.id, guest_token: 'g' + rnd(), image_url: url })
      const theirs = await makeParty()
      const theirPhoto = await makeChild('photos', { party_id: theirs.id, image_url: 'https://example.com/x.jpg' })

      expect(await hostDeletePhoto(form(p, { photo_id: theirPhoto }))).toEqual({ ok: false, error: 'Not found' })
      expect(await exists('photos', theirPhoto)).toBe(true)
      expect(await hostDeletePhoto(form(p, { photo_id: photo }))).toEqual({ ok: true })
      expect(await exists('photos', photo)).toBe(false)
      expect((await sb.storage.from(PHOTO_BUCKET).list(p.id)).data).toEqual([])
      expect(await hostDeletePhoto(form(p))).toEqual({ ok: false, error: 'Invalid input' })
    })
  })

  describe('hostRemoveGuest', () => {
    const NOT_ON_PARTY = 'That guest is no longer on this party'

    async function photoWithFile(partyId: string, guestToken: string) {
      const path = `${partyId}/${rnd()}.jpg`
      const up = await sb.storage.from(PHOTO_BUCKET).upload(path, Buffer.from('x'), { contentType: 'image/jpeg' })
      if (up.error) throw new Error(up.error.message)
      const url = sb.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl
      const id = await makeChild('photos', { party_id: partyId, guest_token: guestToken, image_url: url })
      return { id, file: path.split('/')[1] }
    }

    // Guest 1 has an RSVP (with a reminder email), two claims, a song and a photo;
    // guest 2 has one of each.
    async function seed() {
      const p = await makeParty()
      const item = await makeItem(p.id)
      const guest = async (name: string, claims: number) => {
        const token = 'g' + rnd()
        const rsvp = await makeChild('rsvps', {
          party_id: p.id,
          guest_token: token,
          guest_name: name,
          status: 'yes',
          reminder_email: `guest-${rnd()}@example.com`,
        })
        const claimIds: string[] = []
        for (let i = 0; i < claims; i++) {
          claimIds.push(await makeChild('claims', { party_id: p.id, item_id: item, qty: 1, guest_name: name, guest_token: token }))
        }
        const song = await makeChild('songs', { party_id: p.id, title: `${name}'s song`, guest_token: token })
        const photo = await photoWithFile(p.id, token)
        return { token, rsvp, claims: claimIds, song, photo }
      }
      return { p, g1: await guest('Sam', 2), g2: await guest('Jo', 1) }
    }
    type Seed = Awaited<ReturnType<typeof seed>>
    type Guest = Seed['g1']

    const photoFiles = async (partyId: string) => ((await sb.storage.from(PHOTO_BUCKET).list(partyId)).data ?? []).map((o) => o.name)
    const blocks = async (partyId: string) =>
      ((await sb.from('party_guest_blocks').select('guest_token').eq('party_id', partyId)).data ?? []).map((r) => r.guest_token)

    async function present(g: Guest) {
      return {
        rsvp: await exists('rsvps', g.rsvp),
        claims: await Promise.all(g.claims.map((c) => exists('claims', c))),
        song: await exists('songs', g.song),
        photo: await exists('photos', g.photo.id),
      }
    }
    const allThere = (g: Guest) => ({ rsvp: true, claims: g.claims.map(() => true), song: true, photo: true })
    const allGone = (g: Guest) => ({ rsvp: false, claims: g.claims.map(() => false), song: false, photo: false })

    async function expectRemoved({ p, g1, g2 }: Seed) {
      expect(await present(g1)).toEqual(allGone(g1))
      expect(await photoFiles(p.id)).toEqual([g2.photo.file])
      expect(await blocks(p.id)).toEqual([g1.token])
      expect(await present(g2)).toEqual(allThere(g2))
    }

    it('removes every row of the guest, their photo file, and blocks them, by RSVP id', async () => {
      const s = await seed()
      expect(await hostRemoveGuest(form(s.p, { rsvp_id: s.g1.rsvp }))).toEqual({ ok: true })
      await expectRemoved(s)
    })

    it('works from any of their rows: a claim, a song or a photo', async () => {
      for (const pick of [
        (g: Guest) => ({ claim_id: g.claims[1] }),
        (g: Guest) => ({ song_id: g.song }),
        (g: Guest) => ({ photo_id: g.photo.id }),
      ]) {
        const s = await seed()
        expect(await hostRemoveGuest(form(s.p, pick(s.g1)))).toEqual({ ok: true })
        await expectRemoved(s)
      }
    })

    it('removes their marked photos with every variant, and leaves the other guest\'s files', async () => {
      const s = await seed()
      const mine = await Promise.all([1, 2].map(() => uploadMarkedSet(sb, PHOTO_BUCKET, s.p.id, 'photo', rnd())))
      const theirs = await uploadMarkedSet(sb, PHOTO_BUCKET, s.p.id, 'photo', rnd())
      for (const m of mine) await makeChild('photos', { party_id: s.p.id, guest_token: s.g1.token, image_url: m.url })
      await makeChild('photos', { party_id: s.p.id, guest_token: s.g2.token, image_url: theirs.url })

      expect(await hostRemoveGuest(form(s.p, { rsvp_id: s.g1.rsvp }))).toEqual({ ok: true })
      expect(await folderNames(sb, PHOTO_BUCKET, s.p.id)).toEqual([s.g2.photo.file, ...theirs.names].sort())
      expect(await present(s.g1)).toEqual(allGone(s.g1))
    })

    it('refuses a row the host added, deleting and blocking nothing', async () => {
      const s = await seed()
      const hostSong = await makeChild('songs', { party_id: s.p.id, title: 'Host pick', guest_token: null })
      expect(await hostRemoveGuest(form(s.p, { song_id: hostSong }))).toEqual({ ok: false, error: 'This was added by the host' })
      expect(await exists('songs', hostSong)).toBe(true)
      expect(await present(s.g1)).toEqual(allThere(s.g1))
      expect(await blocks(s.p.id)).toEqual([])
    })

    it("never reaches another party's guest, and says so as for an unknown id", async () => {
      const a = await seed()
      const b = await seed()
      expect(await hostRemoveGuest(form(a.p, { rsvp_id: b.g1.rsvp }))).toEqual({ ok: false, error: NOT_ON_PARTY })
      expect(await hostRemoveGuest(form(a.p, { rsvp_id: crypto.randomUUID() }))).toEqual({ ok: false, error: NOT_ON_PARTY })
      for (const s of [a, b]) {
        expect(await present(s.g1)).toEqual(allThere(s.g1))
        expect(await present(s.g2)).toEqual(allThere(s.g2))
        expect(await blocks(s.p.id)).toEqual([])
      }
    })

    it('refuses anything but exactly one row id', async () => {
      const s = await seed()
      for (const fields of [
        {} as Record<string, string>,
        { rsvp_id: s.g1.rsvp, song_id: s.g1.song },
        { rsvp_id: 'not-a-uuid' },
        { photo_id: 'not-a-uuid' },
      ]) {
        expect(await hostRemoveGuest(form(s.p, fields))).toEqual({ ok: false, error: 'Invalid input' })
      }
      expect(await present(s.g1)).toEqual(allThere(s.g1))
      expect(await blocks(s.p.id)).toEqual([])
    })

    it('is harmless to repeat, and an existing block is no error', async () => {
      const s = await seed()
      // A block left by an earlier, interrupted removal.
      await sb.from('party_guest_blocks').insert({ party_id: s.p.id, guest_token: s.g1.token })
      expect(await hostRemoveGuest(form(s.p, { claim_id: s.g1.claims[0] }))).toEqual({ ok: true })
      await expectRemoved(s)
      expect(await hostRemoveGuest(form(s.p, { rsvp_id: s.g1.rsvp }))).toEqual({ ok: false, error: NOT_ON_PARTY })
      await expectRemoved(s)
    })
  })

  describe('the cover', () => {
    // The set a stored cover URL names: the original and each variant, as folder names.
    const setNames = (partyId: string, url: string) =>
      imageObjectPaths(bucketPathFromUrl(url, COVER_BUCKET) as string, 'cover')
        .map((x) => x.slice(partyId.length + 1))
        .sort()

    it('sets a cover (the original + 4 variants), replaces it (leaving only the new set) and removes it', async () => {
      const p = await makeParty()
      expect(await hostSetCover(form(p, { cover: await png() }))).toEqual({ ok: true })
      const first = (await partyRow(p.id)).cover_image_url as string
      expect(first).toContain(`/${COVER_BUCKET}/${p.id}/cover-`)
      expect(first).toMatch(/\.r1\.jpg$/) // re-encoded by prepareUpload, stored at a marked path
      expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual(setNames(p.id, first))
      expect(await coverObjects(p.id)).toHaveLength(5)

      expect(await hostSetCover(form(p, { cover: await png() }))).toEqual({ ok: true })
      const second = (await partyRow(p.id)).cover_image_url as string
      expect(second).not.toBe(first)
      expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual(setNames(p.id, second))

      expect(await hostRemoveCover(form(p))).toEqual({ ok: true })
      expect((await partyRow(p.id)).cover_image_url).toBeNull()
      expect(await coverObjects(p.id)).toEqual([])
    })

    // A cover stored with variants (a marked set): replacing it and removing it each
    // take the whole set, and a legacy cover beside it is never touched by name.
    it('replacing a marked cover removes its whole set', async () => {
      const p = await makeParty()
      const set = await uploadMarkedSet(sb, COVER_BUCKET, p.id, 'cover', `cover-${rnd()}`)
      expect(set.names).toHaveLength(5)
      await sb.from('parties').update({ cover_image_url: set.url }).eq('id', p.id)

      expect(await hostSetCover(form(p, { cover: await png() }))).toEqual({ ok: true })
      const now = (await partyRow(p.id)).cover_image_url as string
      expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual(setNames(p.id, now))
    })

    it('removing a marked cover removes its whole set', async () => {
      const p = await makeParty()
      const set = await uploadMarkedSet(sb, COVER_BUCKET, p.id, 'cover', `cover-${rnd()}`)
      const stray = await uploadMarkedSet(sb, COVER_BUCKET, p.id, 'cover', `cover-${rnd()}`) // not the row's
      await sb.from('parties').update({ cover_image_url: set.url }).eq('id', p.id)

      expect(await hostRemoveCover(form(p))).toEqual({ ok: true })
      expect((await partyRow(p.id)).cover_image_url).toBeNull()
      expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual(stray.names)
    })

    // The party can be deleted between the guard and the row update (the delete
    // button in another tab). The upload has happened by then; the op must take it
    // back rather than leave a public file under a party that no longer exists.
    it('removes the whole uploaded set and reports not found when the party vanished mid-way', async () => {
      const p = await makeParty()
      await sb.from('parties').delete().eq('id', p.id)
      const ctx = { partyId: p.id, slug: p.slug, hostToken: p.hostToken, signedInHost: async () => null }
      expect(await setCover(ctx, await png())).toEqual({ ok: false, error: 'Not found' })
      expect(await coverObjects(p.id)).toEqual([])
    })

    it('refuses a missing or undecodable file', async () => {
      const p = await makeParty()
      expect((await hostSetCover(form(p))).ok).toBe(false)
      const junk = new File([new Uint8Array([1, 2, 3, 4])], 'x.png', { type: 'image/png' })
      expect((await hostSetCover(form(p, { cover: junk }))).ok).toBe(false)
      expect((await partyRow(p.id)).cover_image_url).toBeNull()
    })
  })

  describe('deleting the party', () => {
    it('deletes the party and its files, and keeps its funnel events', async () => {
      const p = await makeParty()
      await hostSetCover(form(p, { cover: await png() }))
      await sb.from('events').insert({ name: 'guest_viewed', party_id: p.id })
      expect(await hostDeleteParty(form(p))).toEqual({ ok: true })
      expect(await exists('parties', p.id)).toBe(false)
      expect(await coverObjects(p.id)).toEqual([])
      expect(await eventsFor(p.id, 'guest_viewed')).toHaveLength(1)
    })

    it('refuses without the capability', async () => {
      const p = await makeParty()
      expect(await hostDeleteParty(form({ slug: p.slug, hostToken: 'h' + rnd(24) }))).toEqual({
        ok: false,
        error: 'forbidden',
      })
      expect(await exists('parties', p.id)).toBe(true)
    })
  })

  // Ops return readable sentences; the database's own wording (and anything it echoes
  // back, like the offending value) must never reach a page or the app.
  // "Your turn next". Fuller cases are in pass-on.test.ts; these pin the guard and the
  // session door for each action.
  describe('your turn next', () => {
    const over = () => new Date(Date.now() - 2 * 864e5).toISOString()

    it('each action works by the owner session too, and refuses another party’s link', async () => {
      const owner = await makeHost()
      const old = await makeParty({ owner_id: owner, starts_at: over() })
      const next = await makeParty({ owner_id: owner, continues_party_id: old.id, show_on_previous: true })
      const stranger = await makeParty({ starts_at: over() })
      h.jar.set('yp_session', await createSession(owner))
      const bySession = (p: Party, fields: Record<string, string> = {}) => form({ slug: p.slug, hostToken: '' }, fields)

      expect(await hostSetPassOn(bySession(old, { pass_on: 'true' }))).toEqual({ ok: true })
      expect((await partyRow(old.id)).pass_on_at).not.toBeNull()
      expect(await hostSetShowOnPrevious(bySession(next, { show_on_previous: 'false' }))).toEqual({ ok: true })
      expect((await partyRow(next.id)).show_on_previous).toBe(false)

      // The session doesn't own the stranger's party; a link for one party opens no other.
      for (const res of [
        await hostSetPassOn(bySession(stranger, { pass_on: 'true' })),
        await hostHideNextParty(form({ slug: old.slug, hostToken: stranger.hostToken }, { next_slug: next.slug })),
        await hostSetShowOnPrevious(form({ slug: next.slug, hostToken: old.hostToken }, { show_on_previous: 'true' })),
      ]) {
        expect(res).toEqual({ ok: false, error: 'forbidden' })
      }
      expect((await partyRow(stranger.id)).pass_on_at).toBeNull()
      expect((await partyRow(next.id)).continues_party_id).toBe(old.id)

      expect((await hostHideNextParty(bySession(old, { next_slug: next.slug }))).ok).toBe(true)
      expect((await partyRow(next.id)).continues_party_id).toBeNull()
      // Removing it also stops passing the party on.
      expect((await partyRow(old.id)).pass_on_at).toBeNull()
    })
  })

  describe('errors', () => {
    const DB_DETAIL = /unicode|escape|syntax|uuid|violates|constraint|relation|column|null value|"/i
    const NUL = 'a\u0000b' // refused by every host schema's storable refine

    it('refuses a malformed row id as invalid input, before any query', async () => {
      const p = await makeParty()
      for (const res of [
        await hostRemoveItem(form(p, { item_id: 'not-a-uuid' })),
        await hostDeleteClaim(form(p, { claim_id: 'not-a-uuid' })),
        await hostReassignClaim(form(p, { claim_id: 'not-a-uuid', guest_name: 'Alex' })),
        await hostDeleteSong(form(p, { song_id: 'not-a-uuid' })),
        await hostDeleteRsvp(form(p, { rsvp_id: 'not-a-uuid' })),
        await hostDeletePhoto(form(p, { photo_id: 'not-a-uuid' })),
      ]) {
        expect(res).toEqual({ ok: false, error: 'Invalid input' })
      }
    })

    // Every host text field refuses a NUL at validation, so Postgres never sees
    // one; a real database refusal is characterised in host-ops-faults.test.ts
    // with an injected failure.
    it('refuses unstorable text with a readable message, never database detail', async () => {
      const p = await makeParty()
      const results = [
        await postAnnouncement(form(p, { body: NUL })),
        await hostEditDetails(form(p, { title: NUL })),
        await hostAddItem(form(p, { name: NUL, qty_needed: '1' })),
      ]
      for (const r of results) {
        expect(r.ok).toBe(false)
        if (!r.ok) {
          expect(r.error).toMatch(/can’t be stored/)
          expect(r.error).not.toMatch(DB_DETAIL)
        }
      }
      expect((await partyRow(p.id)).title).toBe('Host Actions Party')
    })
  })
})
