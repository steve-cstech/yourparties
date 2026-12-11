import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { png } from '../helpers/images'

// The guest-facing server actions: no raw database or storage text reaches a
// guest, every delete is rate-limited like its write, and a client id is validated
// before it reaches a query.
// Runs against the real local Supabase; self-skips without the secret key.
// next/headers is a per-test cookie jar and IP; the Supabase client is the real
// one behind a fault injector (test/helpers/faulty-client.ts) so that one query
// can be made to fail on demand.

const h = vi.hoisted(() => ({ jar: new Map<string, string>(), ip: '203.0.113.1', reports: [] as Report[], afters: [] as unknown[] }))

// `after` runs its callback at once and keeps its promise, so a test can await the
// alert it started.
vi.mock('next/server', async (orig) => ({
  ...(await orig<typeof import('next/server')>()),
  after: (fn: () => unknown) => void h.afters.push(fn()),
}))
vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))
vi.mock('@/lib/supabase-server', () => import('../helpers/faulty-server-mock'))
vi.mock('@/lib/monitoring', async (orig) => (await import('../helpers/monitoring')).capturing(h.reports, orig))

import { disarm, faults } from '../helpers/faulty-client'
import type { Report } from '../helpers/monitoring'
import { claimItem, unclaimItem, updateClaim } from '@/actions/claims'
import { addSong, deleteSong } from '@/actions/songs'
import { submitRsvp } from '@/actions/rsvp'
import { addPhoto, deletePhoto } from '@/actions/photos'
import { submitReport } from '@/actions/reports'
import { signOut } from '@/actions/account'
import { guestCookieName, hostCookieName, NAME_COOKIE } from '@/lib/identity'
import { BLOCKED_TERMS } from '@/lib/content-filter'
import { newGuestToken } from '@/lib/tokens'
import { rateLimit } from '@/lib/rate-limit'
import { bucketPathFromUrl, PHOTO_BUCKET } from '@/lib/storage'
import { imageObjectPaths, isMarked } from '@/lib/image-variants'
import { createSession, hashToken } from '@/lib/host-auth'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)
const INJECTED = /injected/

let sb: SupabaseClient
let ipCounter = 10

interface Party {
  id: string
  slug: string
  hostToken: string
}

async function makeParty(fields: Record<string, unknown> = {}): Promise<Party> {
  const slug = 'it' + rnd(8)
  const hostToken = 'h' + rnd(24)
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: hostToken, title: 'Guest Actions Party', ...fields })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, slug, hostToken }
}
async function makeItem(partyId: string): Promise<string> {
  const { data, error } = await sb.from('items').insert({ party_id: partyId, name: 'Ice', qty_needed: 5, sort: 0 }).select('id').single()
  if (error) throw new Error(error.message)
  return data.id as string
}
async function makeRow(table: string, row: Record<string, unknown>): Promise<string> {
  const { data, error } = await sb.from(table).insert(row).select('id').single()
  if (error) throw new Error(`${table}: ${error.message}`)
  return data.id as string
}
const exists = async (table: string, id: string) => ((await sb.from(table).select('id').eq('id', id).maybeSingle()).data ?? null) !== null

/** A guest on this party: the per-party cookie, as middleware would have set it. */
function guest(p: Party): string {
  const token = newGuestToken()
  h.jar.set(guestCookieName(p.slug), token)
  return token
}
function form(fields: Record<string, string | Blob>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}
const yesterday = () => new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
const spend = async (key: string, n: number) => {
  for (let i = 0; i < n; i++) await rateLimit(key, n, 60 * 60 * 1000)
}

dbDescribe('guest actions', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  beforeEach(() => {
    h.jar.clear()
    h.reports.length = 0
    h.ip = `203.0.113.${ipCounter++}` // a fresh rate-limit budget per test
  })
  afterEach(() => disarm())

  describe('no raw database or storage text reaches a guest', () => {
    const expectWrapped = (res: { ok: boolean; error?: string }) => {
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.error).not.toMatch(INJECTED)
      expect(h.reports.at(-1)?.throttle).toMatch(/^guest:/)
    }

    it('claimItem, unclaimItem and updateClaim on an RPC transport error', async () => {
      const p = await makeParty()
      const item = await makeItem(p.id)
      const token = guest(p)
      const claim = await makeRow('claims', { party_id: p.id, item_id: item, qty: 1, guest_name: 'Sam', guest_token: token })
      faults.rpc = true
      expectWrapped(await claimItem(form({ slug: p.slug, item_id: item, qty: '1', guest_name: 'Sam' })))
      expectWrapped(await unclaimItem(form({ slug: p.slug, claim_id: claim })))
      expectWrapped(await updateClaim(form({ slug: p.slug, claim_id: claim, qty: '2' })))
    })

    it('addSong and deleteSong on a failed query', async () => {
      const p = await makeParty()
      const token = guest(p)
      const song = await makeRow('songs', { party_id: p.id, title: 'Song', guest_token: token })
      faults.table = 'songs'
      expectWrapped(await addSong(form({ slug: p.slug, title: 'Another', guest_name: 'Sam' })))
      expectWrapped(await deleteSong(form({ slug: p.slug, song_id: song })))
    })

    it('submitRsvp on a failed upsert', async () => {
      const p = await makeParty()
      guest(p)
      faults.table = 'rsvps'
      expectWrapped(await submitRsvp(form({ slug: p.slug, status: 'yes', party_size: '2', guest_name: 'Sam' })))
    })

    it('addPhoto on a failed upload, and on a failed row insert', async () => {
      const p = await makeParty({ starts_at: yesterday() })
      guest(p)
      faults.storageUpload = true
      expectWrapped(await addPhoto(form({ slug: p.slug, photo: await png('photo.png') })))
      disarm()
      faults.table = 'photos'
      expectWrapped(await addPhoto(form({ slug: p.slug, photo: await png('photo.png') })))
      disarm()
      // The failed insert's upload was taken back.
      expect(((await sb.storage.from(PHOTO_BUCKET).list(p.id)).data ?? []).length).toBe(0)
    })

    it('deletePhoto on a failed lookup', async () => {
      const p = await makeParty()
      const token = guest(p)
      const photo = await makeRow('photos', { party_id: p.id, guest_token: token, image_url: `http://x/${PHOTO_BUCKET}/${p.id}/a.jpg` })
      faults.table = 'photos'
      expectWrapped(await deletePhoto(form({ slug: p.slug, photo_id: photo })))
    })

    it('submitReport on a failed insert', async () => {
      const p = await makeParty()
      faults.table = 'reports'
      expectWrapped(await submitReport(form({ slug: p.slug, reason: 'spam' })))
    })
  })

  // A wall photo is stored as a set — the cleaned original at a marked path and its
  // two square tiles — and the row is written only once every object is in.
  describe('the photo set', () => {
    const objects = async (partyId: string) =>
      (((await sb.storage.from(PHOTO_BUCKET).list(partyId)).data ?? []).map((o) => o.name)).sort()
    const expectWrapped = (res: { ok: boolean; error?: string }) => {
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.error).not.toMatch(INJECTED)
    }

    it('addPhoto stores the original and both tiles, and the row points at the marked original', async () => {
      const p = await makeParty({ starts_at: yesterday() })
      guest(p)
      expect(await addPhoto(form({ slug: p.slug, guest_name: 'Sam', photo: await png('photo.png') }))).toEqual({ ok: true })
      const { data: row } = await sb.from('photos').select('image_url').eq('party_id', p.id).single()
      const url = row!.image_url as string
      expect(isMarked(url)).toBe(true)
      const path = bucketPathFromUrl(url, PHOTO_BUCKET) as string
      const names = await objects(p.id)
      expect(names).toHaveLength(3)
      expect(names).toEqual(imageObjectPaths(path, 'photo').map((x) => x.slice(p.id.length + 1)).sort())
    })

    it("a caption name from the guest's own name cookie must pass the typed-name rules", async () => {
      const p = await makeParty({ starts_at: yesterday() })
      guest(p)
      const captions = async () =>
        ((await sb.from('photos').select('added_by_name').eq('party_id', p.id)).data ?? []).map((r) => r.added_by_name).sort()
      h.jar.set(NAME_COOKIE, 'x'.repeat(200))
      expect(await addPhoto(form({ slug: p.slug, photo: await png('photo.png') }))).toEqual({ ok: true })
      h.jar.set(NAME_COOKIE, `the ${BLOCKED_TERMS[0]}`)
      expect(await addPhoto(form({ slug: p.slug, photo: await png('photo.png') }))).toEqual({ ok: true })
      h.jar.set(NAME_COOKIE, 'Priya')
      expect(await addPhoto(form({ slug: p.slug, photo: await png('photo.png') }))).toEqual({ ok: true })
      expect(await captions()).toEqual(['Guest', 'Guest', 'Priya'])
    })

    it('a failed tile upload leaves no objects and no row', async () => {
      const p = await makeParty({ starts_at: yesterday() })
      guest(p)
      faults.storageUploadMatch = /\.s720\.webp$/
      expectWrapped(await addPhoto(form({ slug: p.slug, photo: await png('photo.png') })))
      disarm()
      expect(await objects(p.id)).toEqual([])
      expect((await sb.from('photos').select('id').eq('party_id', p.id)).data).toEqual([])
    })

    it('a failed row insert takes the whole set back', async () => {
      const p = await makeParty({ starts_at: yesterday() })
      guest(p)
      faults.table = 'photos'
      expectWrapped(await addPhoto(form({ slug: p.slug, photo: await png('photo.png') })))
      disarm()
      expect(await objects(p.id)).toEqual([])
    })
  })

  describe('report alert', () => {
    const saved = process.env.ADMIN_EMAILS
    afterEach(() => {
      if (saved === undefined) delete process.env.ADMIN_EMAILS
      else process.env.ADMIN_EMAILS = saved
    })
    const alerts = async (run: () => Promise<unknown>) => {
      process.env.ADMIN_EMAILS = 'founder@x.test'
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      h.afters.length = 0
      await run()
      await Promise.all(h.afters)
      const n = log.mock.calls.filter((c) => String(c[0]).includes('[email:dev]')).length
      log.mockRestore()
      return n
    }

    it('a filed report triggers one alert', async () => {
      const p = await makeParty()
      expect(await alerts(() => submitReport(form({ slug: p.slug, reason: 'spam' })))).toBe(1)
    })

    it('a refused report (unknown slug) triggers none', async () => {
      expect(await alerts(() => submitReport(form({ slug: 'nosuchslug1', reason: 'spam' })))).toBe(0)
    })
  })

  describe('rate limits', () => {
    it('unclaimItem shares the claim budget', async () => {
      const p = await makeParty()
      const token = guest(p)
      const claim = await makeRow('claims', { party_id: p.id, item_id: await makeItem(p.id), qty: 1, guest_name: 'Sam', guest_token: token })
      await spend(`claim:${h.ip}`, 120)
      expect(await unclaimItem(form({ slug: p.slug, claim_id: claim }))).toEqual({ ok: false, error: 'Too many requests. Give it a second and try again.' })
      expect(await exists('claims', claim)).toBe(true)
    })

    it('deleteSong shares the song budget', async () => {
      const p = await makeParty()
      const token = guest(p)
      const song = await makeRow('songs', { party_id: p.id, title: 'Song', guest_token: token })
      await spend(`song:${h.ip}`, 120)
      expect(await deleteSong(form({ slug: p.slug, song_id: song }))).toEqual({ ok: false, error: 'Too many requests. Give it a second and try again.' })
      expect(await exists('songs', song)).toBe(true)
    })

    it('deletePhoto has its own budget, separate from uploads', async () => {
      const p = await makeParty()
      const token = guest(p)
      const photo = await makeRow('photos', { party_id: p.id, guest_token: token, image_url: `http://x/${PHOTO_BUCKET}/${p.id}/a.jpg` })
      await spend(`photo:${h.ip}`, 30) // the upload budget, spent: deletes must still work
      await spend(`photo-del:${h.ip}`, 29)
      expect(await deletePhoto(form({ slug: p.slug, photo_id: photo }))).toEqual({ ok: true })
      const photo2 = await makeRow('photos', { party_id: p.id, guest_token: token, image_url: `http://x/${PHOTO_BUCKET}/${p.id}/b.jpg` })
      expect(await deletePhoto(form({ slug: p.slug, photo_id: photo2 }))).toEqual({ ok: false, error: 'Too many requests. Give it a second and try again.' })
      expect(await exists('photos', photo2)).toBe(true)
    })
  })

  describe('inputs and missing rows', () => {
    it('deletePhoto refuses a photo id that is not a uuid before any query', async () => {
      const p = await makeParty()
      guest(p)
      expect(await deletePhoto(form({ slug: p.slug, photo_id: 'not-a-uuid' }))).toEqual({ ok: false, error: 'Invalid input' })
      expect(await deletePhoto(form({ slug: p.slug }))).toEqual({ ok: false, error: 'Invalid input' })
    })

    it("deleteSong says so when the song isn't the guest's, and deletes nothing", async () => {
      const p = await makeParty()
      guest(p)
      const theirs = await makeRow('songs', { party_id: p.id, title: 'Theirs', guest_token: 'g' + rnd(24) })
      const message = { ok: false, error: "That song isn't yours to remove" }
      expect(await deleteSong(form({ slug: p.slug, song_id: theirs }))).toEqual(message)
      expect(await exists('songs', theirs)).toBe(true)
      expect(await deleteSong(form({ slug: p.slug, song_id: '11111111-1111-4111-8111-111111111111' }))).toEqual(message)
    })
  })

  describe('song_added and the funnel', () => {
    const added = async (partyId: string) =>
      (await sb.from('events').select('id', { count: 'exact', head: true }).eq('party_id', partyId).eq('name', 'song_added')).count ?? 0
    const song = (p: Party, guest_name: string) => addSong(form({ slug: p.slug, title: 'Song', guest_name }))

    it('is logged for a guest with a forged host cookie', async () => {
      const p = await makeParty()
      guest(p)
      h.jar.set(hostCookieName(p.id), 'h' + rnd(24))
      expect(await song(p, 'Forger')).toEqual({ ok: true })
      expect(await added(p.id)).toBe(1)
    })

    it('is logged for a guest, never for the party’s own host', async () => {
      const p = await makeParty()
      guest(p)
      h.jar.set(hostCookieName(p.id), p.hostToken)
      expect(await song(p, 'The Host')).toEqual({ ok: true })
      expect(await added(p.id)).toBe(0)

      h.jar.clear()
      guest(p)
      expect(await song(p, 'A Guest')).toEqual({ ok: true })
      expect(await added(p.id)).toBe(1)
    })
  })
  describe('a removed guest', () => {
    const REMOVED = { ok: false, error: 'The host has removed you from this party.' }
    const count = async (table: string, partyId: string) =>
      (await sb.from(table).select('id', { count: 'exact', head: true }).eq('party_id', partyId)).count ?? 0
    const block = async (p: Party, token: string) => {
      const { error } = await sb.from('party_guest_blocks').insert({ party_id: p.id, guest_token: token })
      if (error) throw new Error(error.message)
    }

    it('is refused every add or change, and nothing is written', async () => {
      const p = await makeParty({ starts_at: yesterday() })
      const item = await makeItem(p.id)
      const token = guest(p)
      const claim = await makeRow('claims', { party_id: p.id, item_id: item, qty: 1, guest_name: 'Sam', guest_token: token })
      await block(p, token)
      const tables = ['claims', 'songs', 'photos', 'rsvps']
      const before = await Promise.all(tables.map((t) => count(t, p.id)))

      expect(await claimItem(form({ slug: p.slug, item_id: item, qty: '1', guest_name: 'Sam' }))).toEqual(REMOVED)
      expect(await updateClaim(form({ slug: p.slug, claim_id: claim, qty: '2' }))).toEqual(REMOVED)
      expect(await submitRsvp(form({ slug: p.slug, status: 'yes', party_size: '2', guest_name: 'Sam' }))).toEqual(REMOVED)
      expect(
        await submitRsvp(form({ slug: p.slug, status: 'yes', party_size: '2', guest_name: 'Sam', reminder_email: 'sam@example.com' })),
      ).toEqual(REMOVED)
      expect(await addSong(form({ slug: p.slug, title: 'Another', guest_name: 'Sam' }))).toEqual(REMOVED)
      expect(await addPhoto(form({ slug: p.slug, photo: await png('photo.png') }))).toEqual(REMOVED)

      expect(await Promise.all(tables.map((t) => count(t, p.id)))).toEqual(before)
      expect((await sb.from('claims').select('qty').eq('id', claim).single()).data?.qty).toBe(1)
      expect(((await sb.storage.from(PHOTO_BUCKET).list(p.id)).data ?? []).length).toBe(0)
    })

    it('can still delete their own claims, songs and photos, and only theirs', async () => {
      const p = await makeParty({ starts_at: yesterday() })
      const item = await makeItem(p.id)
      const token = guest(p)
      const claim = await makeRow('claims', { party_id: p.id, item_id: item, qty: 1, guest_name: 'Sam', guest_token: token })
      const song = await makeRow('songs', { party_id: p.id, title: 'Song', guest_token: token })
      const photo = await makeRow('photos', { party_id: p.id, guest_token: token, image_url: `http://x/${PHOTO_BUCKET}/${p.id}/a.jpg` })
      const otherSong = await makeRow('songs', { party_id: p.id, title: 'Theirs', guest_token: 'someone-else' })
      await block(p, token)

      expect(await unclaimItem(form({ slug: p.slug, claim_id: claim }))).toEqual({ ok: true })
      expect(await deleteSong(form({ slug: p.slug, song_id: song }))).toEqual({ ok: true })
      expect(await deletePhoto(form({ slug: p.slug, photo_id: photo }))).toEqual({ ok: true })
      expect((await deleteSong(form({ slug: p.slug, song_id: otherSong }))).ok).toBe(false)

      expect(await exists('claims', claim)).toBe(false)
      expect(await exists('songs', song)).toBe(false)
      expect(await exists('photos', photo)).toBe(false)
      expect(await exists('songs', otherSong)).toBe(true)
    })

    it('can still report', async () => {
      const p = await makeParty()
      const token = guest(p)
      await block(p, token)
      const res = await submitReport(form({ slug: p.slug, reason: 'spam', detail: 'testing' }))
      expect(res.ok).toBe(true)
    })

    it('fails closed when the block lookup errors, writing nothing', async () => {
      const p = await makeParty()
      const item = await makeItem(p.id)
      guest(p)
      faults.table = 'party_guest_blocks'
      const UNAVAILABLE = { ok: false, error: "Couldn't save that just now. Please try again." }
      expect(await submitRsvp(form({ slug: p.slug, status: 'yes', party_size: '1', guest_name: 'Sam' }))).toEqual(UNAVAILABLE)
      expect(await claimItem(form({ slug: p.slug, item_id: item, qty: '1', guest_name: 'Sam' }))).toEqual(UNAVAILABLE)
      expect(await addSong(form({ slug: p.slug, title: 'Song', guest_name: 'Sam' }))).toEqual(UNAVAILABLE)
      disarm()
      for (const t of ['rsvps', 'claims', 'songs']) expect(await count(t, p.id)).toBe(0)
      expect(h.reports.at(-1)?.throttle).toMatch(/^guest:/)
    })

    it('is blocked on one party only', async () => {
      const a = await makeParty()
      const b = await makeParty()
      const token = guest(a)
      h.jar.set(guestCookieName(b.slug), token)
      await block(a, token)
      expect(await submitRsvp(form({ slug: a.slug, status: 'yes', party_size: '1', guest_name: 'Sam' }))).toEqual(REMOVED)
      expect(await submitRsvp(form({ slug: b.slug, status: 'yes', party_size: '1', guest_name: 'Sam' }))).toEqual({ ok: true })
      expect(await count('rsvps', b.id)).toBe(1)
    })
  })

  // The owner's phone hears about guest replies (Milestone 4b). Expo is replaced by a
  // recording fetch for exp.host only; every other request (Supabase) goes through.
  describe('push to the host', () => {
    const realFetch = globalThis.fetch
    let pushes: { to: string; body: string; title: string }[] = []

    beforeEach(() => {
      pushes = []
      process.env.EXPO_ACCESS_TOKEN = 'expo-test-token'
      vi.stubGlobal('fetch', (async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url)
        if (!u.startsWith('https://exp.host/')) return realFetch(url, init)
        if (u.endsWith('/push/send')) {
          const msgs = JSON.parse(String(init!.body)) as { to: string; body: string; title: string }[]
          pushes.push(...msgs)
          return Response.json({ data: msgs.map(() => ({ status: 'ok', id: 'tk-' + rnd(12) })) })
        }
        return Response.json({ data: {} })
      }) as typeof fetch)
    })
    afterEach(() => {
      vi.unstubAllGlobals()
      delete process.env.EXPO_ACCESS_TOKEN
    })

    /** An owned party with one live device on the owner's account. */
    async function ownedParty(fields: Record<string, unknown> = {}): Promise<Party> {
      const { data: host } = await sb.from('hosts').insert({ email: `push${rnd(10)}@example.com` }).select('id').single()
      const p = await makeParty({ owner_id: host!.id, ...fields })
      const session = await createSession(host!.id as string)
      const { data: s } = await sb.from('host_sessions').select('id').eq('token_hash', hashToken(session)).single()
      await makeRow('host_devices', {
        host_id: host!.id,
        session_id: s!.id,
        expo_push_token: `ExponentPushToken[${rnd(20)}]`,
        platform: 'ios',
      })
      return p
    }
    const settle = async () => {
      await Promise.all(h.afters)
      h.afters.length = 0
    }
    const bodies = async () => {
      await settle()
      return pushes.map((m) => m.body)
    }

    it('each guest write tells the host once', async () => {
      const p = await ownedParty({ starts_at: yesterday() })
      const item = await makeItem(p.id)
      const token = guest(p)
      expect(await submitRsvp(form({ slug: p.slug, status: 'yes', party_size: '1', guest_name: 'Sam' }))).toEqual({ ok: true })
      expect(await claimItem(form({ slug: p.slug, item_id: item, qty: '1', guest_name: 'Sam' }))).toEqual({ ok: true })
      const { data: claim } = await sb.from('claims').select('id').eq('party_id', p.id).eq('guest_token', token).single()
      expect(await updateClaim(form({ slug: p.slug, claim_id: claim!.id, qty: '2' }))).toEqual({ ok: true })
      expect(await addSong(form({ slug: p.slug, title: 'Song', guest_name: 'Sam' }))).toEqual({ ok: true })
      const photo = new File([await png()], 'p.png', { type: 'image/png' })
      expect(await addPhoto(form({ slug: p.slug, guest_name: 'Sam', photo }))).toEqual({ ok: true })
      expect(await bodies()).toEqual([
        'Sam is coming',
        'Sam is bringing something',
        "Sam changed what they're bringing",
        'Sam added a song',
        'Sam added a photo',
      ])
      expect(pushes[0].title).toBe('Guest Actions Party')
    })

    it('a re-saved RSVP with the same answer stays quiet; a changed answer is news', async () => {
      const p = await ownedParty()
      guest(p)
      await submitRsvp(form({ slug: p.slug, status: 'yes', party_size: '1', guest_name: 'Sam' }))
      await submitRsvp(form({ slug: p.slug, status: 'yes', party_size: '2', guest_name: 'Sam', reminder_email: `sam${rnd(6)}@example.com` }))
      await submitRsvp(form({ slug: p.slug, status: 'no', party_size: '1', guest_name: 'Sam' }))
      expect(await bodies()).toEqual(['Sam is coming', "Sam can't make it"])
    })

    it("the host's own clicks and refused writes send nothing", async () => {
      const p = await ownedParty()
      guest(p)
      h.jar.set(hostCookieName(p.id), p.hostToken)
      expect(await submitRsvp(form({ slug: p.slug, status: 'yes', party_size: '1', guest_name: 'Host' }))).toEqual({ ok: true })
      h.jar.delete(hostCookieName(p.id))
      const blocked = guest(p)
      expect((await sb.from('party_guest_blocks').insert({ party_id: p.id, guest_token: blocked })).error).toBeNull()
      expect((await addSong(form({ slug: p.slug, title: 'Song', guest_name: 'Sam' }))).ok).toBe(false)
      expect(await bodies()).toEqual([])
    })

    it('an Expo outage never fails the guest', async () => {
      const p = await ownedParty()
      guest(p)
      vi.stubGlobal('fetch', (async (url: RequestInfo | URL, init?: RequestInit) => {
        if (String(url).startsWith('https://exp.host/')) throw new Error('network down')
        return realFetch(url, init)
      }) as typeof fetch)
      expect(await addSong(form({ slug: p.slug, title: 'Song', guest_name: 'Sam' }))).toEqual({ ok: true })
      await settle()
      expect(h.reports.some((r) => r.area === 'push')).toBe(true)
    })
  })

  describe('host sign-out', () => {
    // redirect() throws; its digest names the target.
    const target = async (run: () => Promise<unknown>) => {
      try {
        await run()
      } catch (err) {
        return String((err as { digest?: string }).digest ?? err).split(';')[2]
      }
      return null
    }

    it('a sign-out the database refuses keeps the session and the cookie, and says so', async () => {
      const { data: host } = await sb.from('hosts').insert({ email: `so${rnd(10)}@example.com` }).select('id').single()
      const session = await createSession(host!.id as string)
      h.jar.set('yp_session', session)
      faults.table = 'host_sessions'
      expect(await target(() => signOut())).toBe('/parties?signout=failed')
      disarm()
      expect(h.jar.get('yp_session')).toBe(session)
      expect((await sb.from('host_sessions').select('id').eq('token_hash', hashToken(session))).data).toHaveLength(1)
      expect(h.reports.some((r) => r.area === 'account')).toBe(true)

      // The retry ends it.
      expect(await target(() => signOut())).toBe('/')
      expect((await sb.from('host_sessions').select('id').eq('token_hash', hashToken(session))).data).toEqual([])
    })
  })
})
