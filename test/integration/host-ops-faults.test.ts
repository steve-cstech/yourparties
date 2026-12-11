import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { png } from '../helpers/images'
import { folderNames, uploadMarkedSet } from '../helpers/image-set'

// The failures the real local Supabase can't be made to produce on demand: a
// lookup that errors, a storage remove that errors (test/helpers/faulty-client.ts
// wraps the real client so one call fails and everything else is real). What each
// op must do then: never clear or delete a row while its file may still be public,
// and never read "lookup failed" as "not found".

vi.mock('@/lib/supabase-server', () => import('../helpers/faulty-server-mock'))

import { counters, disarm, faults, faulty } from '../helpers/faulty-client'
import { editDetails, addItem, addFoodItem, applyEnough, keepAsIs, postAnnouncement, reassignClaim, removeCover, removeGuest, setCover, setItemIcon, setItemQty } from '@/lib/ops/host'
import { COVER_BUCKET, deletePhotoWithFile, PHOTO_BUCKET, uploadImageSet } from '@/lib/storage'
import { prepareUpload } from '@/lib/image'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

async function makeParty() {
  const slug = 'it' + rnd(8)
  const hostToken = 'h' + rnd(24)
  const { data, error } = await sb.from('parties').insert({ guest_slug: slug, host_token: hostToken, title: 'Faults' }).select('id').single()
  if (error) throw new Error(error.message)
  const id = data.id as string
  return { id, ctx: { partyId: id, slug, hostToken, signedInHost: async () => null } }
}
const coverUrl = async (id: string) => (await sb.from('parties').select('cover_image_url').eq('id', id).single()).data!.cover_image_url as string | null
const coverObjects = async (id: string) => ((await sb.storage.from(COVER_BUCKET).list(id)).data ?? []).map((o) => o.name)
const arm = (f: Partial<typeof faults>) => Object.assign(disarm(), f)

dbDescribe('host ops under injected failures', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  afterEach(() => disarm())

  it('postAnnouncement turns a failed insert into a sentence with no database detail', async () => {
    const p = await makeParty()
    arm({ table: 'announcements' })
    const res = await postAnnouncement(p.ctx, { body: 'We moved inside' })
    expect(res).toEqual({ ok: false, error: "Couldn't post the update. Please try again." })
  })

  it('removeCover keeps the row when the file removal fails', async () => {
    const p = await makeParty()
    expect(await setCover(p.ctx, await png())).toEqual({ ok: true })
    const url = await coverUrl(p.id)
    arm({ storageRemove: true })
    const res = await removeCover(p.ctx)
    expect(res.ok).toBe(false)
    expect(res.ok || res.error).not.toMatch(/injected/)
    expect(await coverUrl(p.id)).toBe(url)
    expect(await coverObjects(p.id)).toHaveLength(5)
  })

  it('removeCover fails, with the file and row intact, when the lookup fails', async () => {
    const p = await makeParty()
    expect(await setCover(p.ctx, await png())).toEqual({ ok: true })
    const url = await coverUrl(p.id)
    arm({ table: 'parties' })
    const res = await removeCover(p.ctx)
    expect(res.ok).toBe(false)
    expect(await coverUrl(p.id)).toBe(url)
    expect(await coverObjects(p.id)).toHaveLength(5)
  })

  it('setCover fails before uploading when the lookup fails', async () => {
    const p = await makeParty()
    arm({ table: 'parties' })
    counters.uploads = 0
    const res = await setCover(p.ctx, await png())
    expect(res.ok).toBe(false)
    expect(counters.uploads).toBe(0)
    expect(await coverObjects(p.id)).toEqual([])
  })

  it('setItemIcon reports a failed lookup rather than answering not found', async () => {
    const p = await makeParty()
    const { data: item } = await sb.from('items').insert({ party_id: p.id, name: 'Ice', qty_needed: 1, sort: 0 }).select('id').single()
    arm({ table: 'items' })
    const res = await setItemIcon(p.ctx, { item_id: item!.id as string, icon: 'glass' })
    expect(res.ok).toBe(false)
    expect(res.ok || res.error).not.toBe('Item not found')
    expect(res.ok || res.error).not.toMatch(/injected/)
  })

  // "Have we got enough?": a failed read or RPC is a sentence, never database detail,
  // and a failed read changes nothing.
  it('setItemQty, applyEnough and keepAsIs turn failures into sentences', async () => {
    const p = await makeParty()
    const { data: item } = await sb
      .from('items')
      .insert({ party_id: p.id, name: 'Burgers', qty_needed: 1, per_guests: 1, sort: 0 }) // 3 coming: 1 → 3 proposed
      .select('id')
      .single()
    await sb.from('rsvps').insert({ party_id: p.id, guest_token: 'g' + rnd(20), guest_name: 'Sam', status: 'yes', party_size: 3 })
    const id = item!.id as string
    const results = []
    arm({ rpc: true })
    results.push(await setItemQty(p.ctx, { item_id: id, qty_needed: '4' }))
    results.push(await applyEnough(p.ctx))
    arm({ table: 'rsvps' })
    results.push(await applyEnough(p.ctx))
    arm({ table: 'items' })
    results.push(await keepAsIs(p.ctx, { item_ids: id }))
    disarm()
    for (const res of results) {
      expect(res.ok).toBe(false)
      expect(res.ok || res.error).toMatch(/^Couldn't .* Please try again\.$/)
      expect(res.ok || res.error).not.toMatch(/injected/)
    }
    const { data: row } = await sb.from('items').select('qty_needed, per_guests').eq('id', id).single()
    expect(row).toEqual({ qty_needed: 1, per_guests: 1 })
  })

  // Food needs: a failed read is a sentence, and nothing is added on a guess.
  it('addFoodItem turns a failed read into a sentence and adds nothing', async () => {
    const p = await makeParty()
    await sb.from('rsvps').insert({ party_id: p.id, guest_token: 'g' + rnd(20), guest_name: 'Sam', status: 'yes', party_size: 1, dietary: ['vegan'] })
    for (const table of ['rsvps', 'items']) {
      arm({ table })
      const res = await addFoodItem(p.ctx, { need: 'vegan' })
      expect(res).toEqual({ ok: false, error: "Couldn't add it to the list. Please try again." })
    }
    disarm()
    expect((await sb.from('items').select('id').eq('party_id', p.id)).data).toEqual([])
  })

  it('deletePhotoWithFile reports a failed lookup rather than not_found', async () => {
    const p = await makeParty()
    const { data: photo } = await sb
      .from('photos')
      .insert({ party_id: p.id, guest_token: 'g' + rnd(), image_url: `http://x/${PHOTO_BUCKET}/${p.id}/nope.jpg` })
      .select('id')
      .single()
    arm({ table: 'photos' })
    const res = await deletePhotoWithFile(faulty(sb), { partyId: p.id, photoId: photo!.id as string })
    // storage.ts deliberately returns the detail for a row failure: every caller
    // wraps it (the host op through failed(), the guest action through guestFailed).
    expect(res).toMatchObject({ ok: false, reason: 'row' })
  })

  // removeGuest fixtures: a party-scoped row (its id), and whether a row still exists.
  const insertRow = async (partyId: string, table: string, row: Record<string, unknown>) => {
    const { data, error } = await sb.from(table).insert({ party_id: partyId, ...row }).select('id').single()
    if (error) throw new Error(`${table}: ${error.message}`)
    return data.id as string
  }
  const has = async (table: string, id: string) => !!(await sb.from(table).select('id').eq('id', id).maybeSingle()).data

  // A marked cover (original + variants) leaves in ONE remove() call, and a failed
  // call stops with the whole set and the row in place.
  it('removeCover takes a marked set in one call, and keeps all of it when that call fails', async () => {
    const p = await makeParty()
    const set = await uploadMarkedSet(sb, COVER_BUCKET, p.id, 'cover', `cover-${rnd()}`)
    await sb.from('parties').update({ cover_image_url: set.url }).eq('id', p.id)

    arm({ storageRemove: true })
    expect((await removeCover(p.ctx)).ok).toBe(false)
    expect(await coverUrl(p.id)).toBe(set.url)
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual(set.names)

    disarm()
    counters.removes = 0
    expect(await removeCover(p.ctx)).toEqual({ ok: true })
    expect(counters.removes).toBe(1)
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual([])
  })

  it('setCover removes a replaced marked set in one call', async () => {
    const p = await makeParty()
    const set = await uploadMarkedSet(sb, COVER_BUCKET, p.id, 'cover', `cover-${rnd()}`)
    await sb.from('parties').update({ cover_image_url: set.url }).eq('id', p.id)
    counters.removes = 0
    expect(await setCover(p.ctx, await png())).toEqual({ ok: true })
    expect(counters.removes).toBe(1)
    expect(await coverObjects(p.id)).toHaveLength(5)
    expect(await coverObjects(p.id)).not.toContain(set.names[0])
  })

  it('deletePhotoWithFile takes a marked photo in one call, and keeps all of it when that call fails', async () => {
    const p = await makeParty()
    const set = await uploadMarkedSet(sb, PHOTO_BUCKET, p.id, 'photo', rnd())
    const photoId = await insertRow(p.id, 'photos', { guest_token: 'g' + rnd(), image_url: set.url })
    const fsb = faulty(sb)

    arm({ storageRemove: true })
    expect(await deletePhotoWithFile(fsb, { partyId: p.id, photoId })).toMatchObject({ ok: false, reason: 'files' })
    expect(await has('photos', photoId)).toBe(true)
    expect(await folderNames(sb, PHOTO_BUCKET, p.id)).toEqual(set.names)

    disarm()
    counters.removes = 0
    expect(await deletePhotoWithFile(fsb, { partyId: p.id, photoId })).toEqual({ ok: true })
    expect(counters.removes).toBe(1)
    expect(await folderNames(sb, PHOTO_BUCKET, p.id)).toEqual([])
  })

  // A cover is stored as a set (uploadImageSet): if any one object fails to upload,
  // whatever landed is taken back and the row is never written — whether the failure
  // is the original or one variant.
  it('setCover leaves no objects and no row change when any upload of the set fails', async () => {
    const p = await makeParty()
    for (const match of [/\.r1\.jpg$/, /\.r1\.w960\.webp$/, /\.r1\.og\.jpg$/]) {
      arm({ storageUploadMatch: match })
      const res = await setCover(p.ctx, await png())
      expect(res).toEqual({ ok: false, error: "Couldn't save the cover. Please try again." })
      expect(await coverUrl(p.id)).toBeNull()
      expect(await coverObjects(p.id)).toEqual([])
    }

    // With a cover already set, a failed replacement keeps the old set and the row.
    disarm()
    expect(await setCover(p.ctx, await png())).toEqual({ ok: true })
    const url = await coverUrl(p.id)
    const before = await folderNames(sb, COVER_BUCKET, p.id)
    expect(before).toHaveLength(5)
    arm({ storageUploadMatch: /\.w480\.webp$/ })
    expect((await setCover(p.ctx, await png())).ok).toBe(false)
    expect(await coverUrl(p.id)).toBe(url)
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual(before)
  })

  // An unmarked path would store variants that nothing can find from the row's URL.
  it('uploadImageSet refuses an unmarked path and uploads nothing', async () => {
    const p = await makeParty()
    const img = await prepareUpload(await png(), 'cover')
    if (!img.ok) throw new Error(img.error)
    counters.uploads = 0
    expect((await uploadImageSet(faulty(sb), COVER_BUCKET, `${p.id}/cover-${rnd()}.jpg`, img)).ok).toBe(false)
    expect(counters.uploads).toBe(0)
    expect(await coverObjects(p.id)).toEqual([])
  })

  // The block goes in first, so a removal that stops on a photo it couldn't delete
  // leaves the guest unable to write and their rows in place for a retry.
  it('removeGuest stops on a failed photo file removal, blocked, and a retry finishes', async () => {
    const p = await makeParty()
    const token = 'g' + rnd()
    const path = `${p.id}/${rnd()}.jpg`
    const up = await sb.storage.from(PHOTO_BUCKET).upload(path, Buffer.from('x'), { contentType: 'image/jpeg' })
    if (up.error) throw new Error(up.error.message)
    const url = sb.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl
    const insert = (table: string, row: Record<string, unknown>) => insertRow(p.id, table, row)
    const rsvp = await insert('rsvps', { guest_token: token, guest_name: 'Sam', status: 'yes' })
    const song = await insert('songs', { guest_token: token, title: 'Song' })
    const photo = await insert('photos', { guest_token: token, image_url: url })
    const left = async () => ({
      rsvp: await has('rsvps', rsvp),
      song: await has('songs', song),
      photo: await has('photos', photo),
      files: ((await sb.storage.from(PHOTO_BUCKET).list(p.id)).data ?? []).length,
      blocked: !!(await sb.from('party_guest_blocks').select('guest_token').eq('party_id', p.id).eq('guest_token', token).maybeSingle()).data,
    })

    arm({ storageRemove: true })
    const res = await removeGuest(p.ctx, { rsvp_id: rsvp })
    expect(res).toEqual({ ok: false, error: "Couldn't remove that guest. Please try again." })
    expect(await left()).toEqual({ rsvp: true, song: true, photo: true, files: 1, blocked: true })

    disarm()
    expect(await removeGuest(p.ctx, { rsvp_id: rsvp })).toEqual({ ok: true })
    expect(await left()).toEqual({ rsvp: false, song: false, photo: false, files: 0, blocked: true })
  })

  // Several guests' photos leave in ONE remove() call: every marked set at once, and
  // a failed call keeps every object and every row for the retry.
  it('removeGuest takes every marked photo set in one call, and keeps all of it when that call fails', async () => {
    const p = await makeParty()
    const token = 'g' + rnd()
    const a = await uploadMarkedSet(sb, PHOTO_BUCKET, p.id, 'photo', rnd())
    const b = await uploadMarkedSet(sb, PHOTO_BUCKET, p.id, 'photo', rnd())
    const rsvp = await insertRow(p.id, 'rsvps', { guest_token: token, guest_name: 'Sam', status: 'yes' })
    const photoA = await insertRow(p.id, 'photos', { guest_token: token, image_url: a.url })
    const photoB = await insertRow(p.id, 'photos', { guest_token: token, image_url: b.url })
    const all = [...a.names, ...b.names].sort()

    arm({ storageRemove: true })
    expect((await removeGuest(p.ctx, { rsvp_id: rsvp })).ok).toBe(false)
    expect([await has('photos', photoA), await has('photos', photoB), await has('rsvps', rsvp)]).toEqual([true, true, true])
    expect(await folderNames(sb, PHOTO_BUCKET, p.id)).toEqual(all)

    disarm()
    counters.removes = 0
    expect(await removeGuest(p.ctx, { rsvp_id: rsvp })).toEqual({ ok: true })
    expect(counters.removes).toBe(1)
    expect([await has('photos', photoA), await has('photos', photoB), await has('rsvps', rsvp)]).toEqual([false, false, false])
    expect(await folderNames(sb, PHOTO_BUCKET, p.id)).toEqual([])
  })

  // What every op does with a failed write: the sentence, never the database's words.
  it('turns a failed write into a sentence with no database detail', async () => {
    const p = await makeParty()
    const { data: item } = await sb.from('items').insert({ party_id: p.id, name: 'Ice', qty_needed: 1, sort: 0 }).select('id').single()
    const { data: claim } = await sb
      .from('claims')
      .insert({ party_id: p.id, item_id: item!.id, qty: 1, guest_name: 'Sam', guest_token: 'g' + rnd() })
      .select('id')
      .single()
    const cases: [string, string, () => Promise<{ ok: boolean; error?: string }>][] = [
      ['parties', "Couldn't save the details. Please try again.", () => editDetails(p.ctx, { title: 'New' })],
      ['items', "Couldn't add the item. Please try again.", () => addItem(p.ctx, { name: 'Ice', qty_needed: '1' })],
      ['claims', "Couldn't change the name. Please try again.", () => reassignClaim(p.ctx, { claim_id: claim!.id as string, guest_name: 'Alex' })],
    ]
    for (const [table, message, run] of cases) {
      arm({ table })
      const res = await run()
      expect(res).toEqual({ ok: false, error: message })
    }
  })
})
