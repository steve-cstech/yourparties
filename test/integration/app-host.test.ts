import { describe, it, expect } from 'vitest'
import { GET as hostGet } from '@/app/api/app/v1/parties/[slug]/host/route'
import { DELETE as deleteParty } from '@/app/api/app/v1/parties/[slug]/route'
import { POST as details } from '@/app/api/app/v1/parties/[slug]/host/details/route'
import { POST as payment } from '@/app/api/app/v1/parties/[slug]/host/payment/route'
import { POST as guestList } from '@/app/api/app/v1/parties/[slug]/host/guest-list/route'
import { POST as remind } from '@/app/api/app/v1/parties/[slug]/host/remind/route'
import { POST as items } from '@/app/api/app/v1/parties/[slug]/host/items/route'
import { POST as itemIcon } from '@/app/api/app/v1/parties/[slug]/host/items/icon/route'
import { POST as itemRemove } from '@/app/api/app/v1/parties/[slug]/host/items/remove/route'
import { POST as itemQty } from '@/app/api/app/v1/parties/[slug]/host/items/qty/route'
import { POST as itemsEnough } from '@/app/api/app/v1/parties/[slug]/host/items/enough/route'
import { POST as itemsKeep } from '@/app/api/app/v1/parties/[slug]/host/items/keep/route'
import { POST as itemsFood } from '@/app/api/app/v1/parties/[slug]/host/items/food/route'
import { POST as announce } from '@/app/api/app/v1/parties/[slug]/host/announcements/route'
import { POST as announceDelete } from '@/app/api/app/v1/parties/[slug]/host/announcements/delete/route'
import { POST as claimDelete } from '@/app/api/app/v1/parties/[slug]/host/claims/delete/route'
import { POST as claimReassign } from '@/app/api/app/v1/parties/[slug]/host/claims/reassign/route'
import { POST as songDelete } from '@/app/api/app/v1/parties/[slug]/host/songs/delete/route'
import { POST as rsvpDelete } from '@/app/api/app/v1/parties/[slug]/host/rsvps/delete/route'
import { POST as photoDelete } from '@/app/api/app/v1/parties/[slug]/host/photos/delete/route'
import { POST as cover } from '@/app/api/app/v1/parties/[slug]/host/cover/route'
import { POST as coverRemove } from '@/app/api/app/v1/parties/[slug]/host/cover/remove/route'
import { POST as share } from '@/app/api/app/v1/parties/[slug]/share/route'
import { POST as passOn } from '@/app/api/app/v1/parties/[slug]/host/pass-on/route'
import { POST as showOnPrevious } from '@/app/api/app/v1/parties/[slug]/host/show-on-previous/route'
import { POST as hideNext } from '@/app/api/app/v1/parties/[slug]/host/next-party/hide/route'
import { POST as datesAdd } from '@/app/api/app/v1/parties/[slug]/host/dates/route'
import { POST as datesRemove } from '@/app/api/app/v1/parties/[slug]/host/dates/remove/route'
import { POST as datesPick } from '@/app/api/app/v1/parties/[slug]/host/dates/pick/route'
import { POST as datesReopen } from '@/app/api/app/v1/parties/[slug]/host/dates/reopen/route'
import { GET as byLink } from '@/app/api/app/v1/parties/by-link/route'
import { newHostToken } from '@/lib/tokens'
import { COVER_BUCKET } from '@/lib/storage'
import { png } from '../helpers/images'
import { createSession } from '@/lib/host-auth'
import { bearer, dbDescribe, eventsOf, itemsOf, newHost, newParty, partyBySlug, request, rnd, sb, slugCtx } from './app-helpers'

const base = (slug: string) => `/api/app/v1/parties/${slug}`
const link = (token: string) => ({ 'x-host-token': token })
const call = (h: (r: Request, c: never) => Promise<Response>, slug: string, path: string, body: unknown, headers: Record<string, string>) =>
  h(request(`${base(slug)}/${path}`, { body, headers }), slugCtx(slug))

async function seedFull(ownerId: string | null = null) {
  const p = await newParty(ownerId, { starts_at: new Date(Date.now() + 3 * 864e5).toISOString() })
  const gt = 'guest-secret-' + rnd(12)
  const { data: item } = await sb.from('items').insert({ party_id: p.id, name: 'Ice', qty_needed: 3, sort: 0 }).select('id').single()
  const { data: claim } = await sb
    .from('claims')
    .insert({ party_id: p.id, item_id: item!.id, qty: 1, guest_name: 'Sam', guest_token: gt })
    .select('id')
    .single()
  await sb.from('rsvps').insert({ party_id: p.id, guest_token: gt, guest_name: 'Sam', status: 'yes', party_size: 1 })
  return { ...p, gt, itemId: item!.id as string, claimId: claim!.id as string }
}

dbDescribe('GET /parties/[slug]/host', () => {
  it('returns the dashboard for the link, with no host or guest token', async () => {
    const p = await seedFull()
    const res = await hostGet(request(`${base(p.slug)}/host`, { headers: link(p.token) }), slugCtx(p.slug))
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).not.toMatch(/host_token|guest_token/)
    expect(text).not.toContain(p.token)
    expect(text).not.toContain(p.gt)
    const view = JSON.parse(text)
    expect(view.items[0].remaining).toBe(2)
    expect(view.rsvps[0].guestKey).toEqual(expect.any(String))
    expect(view).toHaveProperty('templateKey')
  })

  it('returns it for the owner session, and account.kind is owned', async () => {
    const host = await newHost()
    const p = await seedFull(host.id)
    const session = await createSession(host.id)
    const res = await hostGet(request(`${base(p.slug)}/host`, { headers: bearer(session) }), slugCtx(p.slug))
    expect(res.status).toBe(200)
    expect((await res.json()).account.kind).toBe('owned')
  })

  it('link plus the owner bearer: account.kind is owned and remindNextYear.canSet is true', async () => {
    const host = await newHost()
    const p = await seedFull(host.id)
    const session = await createSession(host.id)
    const res = await hostGet(request(`${base(p.slug)}/host`, { headers: { ...link(p.token), ...bearer(session) } }), slugCtx(p.slug))
    const view = await res.json()
    expect(view.account.kind).toBe('owned')
    expect(view.remindNextYear.canSet).toBe(true)
  })

  it('is 403 for a session that does not own the party, and for a wrong link', async () => {
    const other = await newHost()
    const p = await seedFull()
    const session = await createSession(other.id)
    expect((await hostGet(request(`${base(p.slug)}/host`, { headers: bearer(session) }), slugCtx(p.slug))).status).toBe(403)
    const wrong = (await newParty()).token
    expect((await hostGet(request(`${base(p.slug)}/host`, { headers: link(wrong) }), slugCtx(p.slug))).status).toBe(403)
  })

  it('a valid link with a malformed bearer is a 401, not a dashboard', async () => {
    const p = await seedFull()
    const res = await hostGet(
      request(`${base(p.slug)}/host`, { headers: { ...link(p.token), authorization: 'Bearer nope' } }),
      slugCtx(p.slug),
    )
    expect(res.status).toBe(401)
    expect((await res.json()).error).toBe('session_expired')
  })
})

dbDescribe('op routes', () => {
  it('details: edits with the form’s strings, blank host_name clears', async () => {
    const p = await seedFull()
    await sb.from('parties').update({ host_name: 'Old' }).eq('id', p.id)
    const res = await call(details, p.slug, 'host/details', {
      title: 'New title', host_name: '', starts_at: '2026-07-01T19:00', location_text: 'Park', headcount_est: '12', vibe: 'chill',
    }, link(p.token))
    expect(res.status).toBe(200)
    const row = await partyBySlug(p.slug)
    expect(row).toMatchObject({ title: 'New title', host_name: null, location_text: 'Park', headcount_est: 12, vibe: 'chill' })
    expect(new Date(row.starts_at).toISOString()).toBe('2026-07-01T18:00:00.000Z')
  })

  it('details: a missing or blank title is 400 rejected "Give your party a title"', async () => {
    const p = await seedFull()
    for (const body of [{ host_name: 'x' }, { title: '   ' }]) {
      const res = await call(details, p.slug, 'host/details', body, link(p.token))
      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json).toMatchObject({ error: 'rejected', message: 'Give your party a title' })
    }
  })

  it('details: an over-long title gets a length message, not the missing-title one', async () => {
    const p = await seedFull()
    const res = await call(details, p.slug, 'host/details', { title: 'x'.repeat(121) }, link(p.token))
    expect(res.status).toBe(400)
    expect((await res.json()).message).not.toBe('Give your party a title')
  })

  it('details: a non-numeric headcount is 400 rejected with the readable message', async () => {
    const p = await seedFull()
    const res = await call(details, p.slug, 'host/details', { title: 'T', headcount_est: 'lots' }, link(p.token))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: 'rejected', message: 'Enter the headcount as a whole number' })
  })

  it('items: add, set icon, remove — another party’s item_id is ignored (cross-party guard)', async () => {
    const a = await seedFull()
    const b = await seedFull()
    const bad = await call(items, a.slug, 'host/items', { name: '', qty_needed: '2' }, link(a.token))
    expect((await bad.json()).message).toBe('Name the item')
    const badQty = await call(items, a.slug, 'host/items', { name: 'Cups', qty_needed: 'x' }, link(a.token))
    expect((await badQty.json()).message).toBe('Enter how many are needed')

    expect((await call(items, a.slug, 'host/items', { name: 'Cups', qty_needed: '4', icon: '' }, link(a.token))).status).toBe(200)
    const cups = (await itemsOf(a.id)).find((i) => i.name === 'Cups')!
    expect(cups.qty_needed).toBe(4)

    expect((await call(itemIcon, a.slug, 'host/items/icon', { item_id: cups.id, icon: 'cake' }, link(a.token))).status).toBe(200)
    expect((await itemsOf(a.id)).find((i) => i.id === cups.id)!.icon).toBe('cake')
    // party B's item against party A: refused, untouched
    const x = await call(itemIcon, a.slug, 'host/items/icon', { item_id: b.itemId, icon: 'cake' }, link(a.token))
    expect(x.status).toBe(400)
    expect((await itemsOf(b.id))[0].icon).toBeNull()
    expect((await call(itemRemove, a.slug, 'host/items/remove', { item_id: b.itemId }, link(a.token))).status).toBe(200)
    expect(await itemsOf(b.id)).toHaveLength(1)
    expect((await call(itemRemove, a.slug, 'host/items/remove', { item_id: cups.id }, link(a.token))).status).toBe(200)
    expect((await itemsOf(a.id)).find((i) => i.id === cups.id)).toBeUndefined()
  })

  // "Have we got enough?" through the app's door: the same ops, string fields, an
  // exact key list.
  it('items: a rule on add, an amount edit floored at claims, enough and keep — cross-party ids refused', async () => {
    const a = await seedFull() // Ice 3, Sam claims 1, Sam going (1)
    const b = await seedFull()
    expect((await call(items, a.slug, 'host/items', { name: 'Burgers', qty_needed: '0', per_guests: '1' }, link(a.token))).status).toBe(200)
    const burgers = (await itemsOf(a.id)).find((i) => i.name === 'Burgers')!
    expect(burgers.per_guests).toBe(1)

    // An amount edit: floored at the claim, with the notice; party B's item refused.
    const floor = await call(itemQty, a.slug, 'host/items/qty', { item_id: a.itemId, qty_needed: '0' }, link(a.token))
    expect(floor.status).toBe(200)
    expect(await floor.json()).toEqual({ ok: true, notice: 'Guests have already said they’ll bring 1, so it’s set to 1.' })
    expect((await itemsOf(a.id)).find((i) => i.id === a.itemId)!.qty_needed).toBe(1)
    const cross = await call(itemQty, a.slug, 'host/items/qty', { item_id: b.itemId, qty_needed: '50' }, link(a.token))
    expect(cross.status).toBe(400)
    expect((await cross.json()).message).toBe('Item not found')
    expect((await itemsOf(b.id))[0].qty_needed).toBe(3)
    const extra = await call(itemQty, a.slug, 'host/items/qty', { item_id: a.itemId, qty_needed: '2', to: '9' }, link(a.token))
    expect(extra.status).toBe(400)
    // The rule rides along: a number sets it, 'none' clears it.
    const ruleOf = async () => (await itemsOf(a.id)).find((i) => i.id === a.itemId)!.per_guests
    expect((await call(itemQty, a.slug, 'host/items/qty', { item_id: a.itemId, qty_needed: '3', per_guests: '5' }, link(a.token))).status).toBe(200)
    expect(await ruleOf()).toBe(5)
    expect((await call(itemQty, a.slug, 'host/items/qty', { item_id: a.itemId, qty_needed: '3', per_guests: 'none' }, link(a.token))).status).toBe(200)
    expect(await ruleOf()).toBeNull()

    // Update list: Burgers 0 → 1 for the one guest going; ignores any body.
    const applied = await itemsEnough(request(`${base(a.slug)}/host/items/enough`, { method: 'POST', headers: link(a.token) }), slugCtx(a.slug))
    expect(applied.status).toBe(200)
    expect(await applied.json()).toEqual({ ok: true, notice: 'Updated 1 item ✓' })
    expect((await itemsOf(a.id)).find((i) => i.name === 'Burgers')!.qty_needed).toBe(1)

    // Keep as is: clears the rule on A's listed item only.
    await sb.from('items').update({ per_guests: 1 }).eq('id', b.itemId)
    const kept = await call(itemsKeep, a.slug, 'host/items/keep', { item_ids: `${burgers.id},${b.itemId}` }, link(a.token))
    expect(kept.status).toBe(200)
    expect((await itemsOf(a.id)).find((i) => i.name === 'Burgers')!.per_guests).toBeNull()
    expect((await itemsOf(b.id))[0].per_guests).toBe(1)
    const badIds = await call(itemsKeep, a.slug, 'host/items/keep', { item_ids: 'nope' }, link(a.token))
    expect(badIds.status).toBe(400)
    expect((await badIds.json()).message).toBe('Invalid input')
  })

  it('claims: reassign and delete; a party-B claim_id against party A changes nothing', async () => {
    const a = await seedFull()
    const b = await seedFull()
    await call(claimReassign, a.slug, 'host/claims/reassign', { claim_id: b.claimId, guest_name: 'Zed' }, link(a.token))
    expect((await sb.from('claims').select('guest_name').eq('id', b.claimId).single()).data!.guest_name).toBe('Sam')
    await call(claimDelete, a.slug, 'host/claims/delete', { claim_id: b.claimId }, link(a.token))
    expect((await sb.from('claims').select('id').eq('id', b.claimId)).data).toHaveLength(1)

    expect((await call(claimReassign, a.slug, 'host/claims/reassign', { claim_id: a.claimId, guest_name: 'Zed' }, link(a.token))).status).toBe(200)
    expect((await sb.from('claims').select('guest_name').eq('id', a.claimId).single()).data!.guest_name).toBe('Zed')
    expect((await call(claimDelete, a.slug, 'host/claims/delete', { claim_id: a.claimId }, link(a.token))).status).toBe(200)
    expect((await sb.from('claims').select('id').eq('id', a.claimId)).data).toHaveLength(0)
  })

  it('rsvps, songs and photos: delete scoped to the party', async () => {
    const a = await seedFull()
    const b = await seedFull()
    const { data: song } = await sb.from('songs').insert({ party_id: b.id, title: 'S', guest_token: 'g' }).select('id').single()
    const { data: rsvp } = await sb.from('rsvps').select('id').eq('party_id', b.id).single()
    await call(songDelete, a.slug, 'host/songs/delete', { song_id: song!.id }, link(a.token))
    await call(rsvpDelete, a.slug, 'host/rsvps/delete', { rsvp_id: rsvp!.id }, link(a.token))
    expect((await sb.from('songs').select('id').eq('id', song!.id)).data).toHaveLength(1)
    expect((await sb.from('rsvps').select('id').eq('id', rsvp!.id)).data).toHaveLength(1)
    const { data: mine } = await sb.from('songs').insert({ party_id: a.id, title: 'S', guest_token: 'g' }).select('id').single()
    expect((await call(songDelete, a.slug, 'host/songs/delete', { song_id: mine!.id }, link(a.token))).status).toBe(200)
    const { data: mineRsvp } = await sb.from('rsvps').select('id').eq('party_id', a.id).single()
    expect((await call(rsvpDelete, a.slug, 'host/rsvps/delete', { rsvp_id: mineRsvp!.id }, link(a.token))).status).toBe(200)
    expect((await sb.from('rsvps').select('id').eq('party_id', a.id)).data).toHaveLength(0)
    const { data: photo } = await sb.from('photos').insert({ party_id: a.id, guest_token: 'g', image_url: 'https://example.com/p.jpg' }).select('id').single()
    const { data: bPhoto } = await sb.from('photos').insert({ party_id: b.id, guest_token: 'g', image_url: 'https://example.com/p.jpg' }).select('id').single()
    await call(photoDelete, a.slug, 'host/photos/delete', { photo_id: bPhoto!.id }, link(a.token))
    expect((await sb.from('photos').select('id').eq('id', bPhoto!.id)).data).toHaveLength(1)
    await call(photoDelete, a.slug, 'host/photos/delete', { photo_id: photo!.id }, link(a.token))
    expect((await sb.from('photos').select('id').eq('id', photo!.id)).data).toHaveLength(0)
  })

  it('announcements: post without email_guests → no email_sends row; with "on" → claims made (dry run); delete', async () => {
    const p = await seedFull()
    await sb.from('rsvps').update({ reminder_email: 'sam@example.com', reminder_email_confirmed_at: new Date().toISOString() }).eq('party_id', p.id)
    expect((await call(announce, p.slug, 'host/announcements', { body: 'Quiet one', email_guests: 'false' }, link(p.token))).status).toBe(200)
    const count = async () => (await sb.from('email_sends').select('id', { count: 'exact', head: true }).eq('party_id', p.id)).count
    expect(await count()).toBe(0)
    expect((await call(announce, p.slug, 'host/announcements', { body: 'Loud one', email_guests: 'on' }, link(p.token))).status).toBe(200)
    expect(await count()).toBe(1)
    const { data: rows } = await sb.from('announcements').select('id, body').eq('party_id', p.id)
    expect(rows).toHaveLength(2)
    const quiet = rows!.find((r) => r.body === 'Quiet one')!
    expect((await call(announceDelete, p.slug, 'host/announcements/delete', { announcement_id: quiet.id }, link(p.token))).status).toBe(200)
    expect((await sb.from('announcements').select('id').eq('party_id', p.id)).data).toHaveLength(1)
  })

  it('payment and guest-list: saved from the form’s strings', async () => {
    const p = await seedFull()
    expect((await call(payment, p.slug, 'host/payment', { payment_url: 'https://monzo.me/sam', cost_total: '40' }, link(p.token))).status).toBe(200)
    expect(await partyBySlug(p.slug)).toMatchObject({ payment_url: 'https://monzo.me/sam', cost_total_pence: 4000 })
    expect((await call(guestList, p.slug, 'host/guest-list', { guest_list_visible: 'false' }, link(p.token))).status).toBe(200)
    expect((await partyBySlug(p.slug)).guest_list_visible).toBe(false)
  })

  it('remind: the link alone is 400 rejected "Sign in…"; with link + the owner’s bearer it sets remind_next_year', async () => {
    const host = await newHost()
    const p = await seedFull(host.id)
    const alone = await call(remind, p.slug, 'host/remind', { remind_next_year: 'true' }, link(p.token))
    expect(alone.status).toBe(400)
    expect((await alone.json()).message).toMatch(/^Sign in/)
    const session = await createSession(host.id)
    const ok = await call(remind, p.slug, 'host/remind', { remind_next_year: 'true' }, { ...link(p.token), ...bearer(session) })
    expect(ok.status).toBe(200)
    expect((await partyBySlug(p.slug)).remind_next_year).toBe(true)
  })

  it('DELETE /parties/[slug] removes the party and keeps its events', async () => {
    const p = await seedFull()
    await sb.from('events').insert({ name: 'party_created', party_id: p.id, props: {} })
    const res = await deleteParty(request(base(p.slug), { method: 'DELETE', headers: link(p.token) }), slugCtx(p.slug))
    expect(res.status).toBe(200)
    expect((await sb.from('parties').select('id').eq('id', p.id)).data).toHaveLength(0)
    expect((await eventsOf(p.id)).length).toBeGreaterThan(0)
  })

  it('every route is 403 with no capability and 401 with a malformed X-Host-Token', async () => {
    const p = await seedFull()
    const table: [(r: Request, c: never) => Promise<Response>, string, string][] = [
      [details, 'POST', 'host/details'], [payment, 'POST', 'host/payment'], [guestList, 'POST', 'host/guest-list'],
      [remind, 'POST', 'host/remind'], [items, 'POST', 'host/items'], [itemIcon, 'POST', 'host/items/icon'],
      [itemRemove, 'POST', 'host/items/remove'], [itemQty, 'POST', 'host/items/qty'],
      [itemsEnough, 'POST', 'host/items/enough'], [itemsKeep, 'POST', 'host/items/keep'],
      [itemsFood, 'POST', 'host/items/food'], [announce, 'POST', 'host/announcements'],
      [announceDelete, 'POST', 'host/announcements/delete'], [claimDelete, 'POST', 'host/claims/delete'],
      [claimReassign, 'POST', 'host/claims/reassign'], [songDelete, 'POST', 'host/songs/delete'],
      [rsvpDelete, 'POST', 'host/rsvps/delete'], [photoDelete, 'POST', 'host/photos/delete'],
      [cover, 'POST', 'host/cover'], [coverRemove, 'POST', 'host/cover/remove'],
      [passOn, 'POST', 'host/pass-on'], [showOnPrevious, 'POST', 'host/show-on-previous'],
      [hideNext, 'POST', 'host/next-party/hide'],
      [datesAdd, 'POST', 'host/dates'], [datesRemove, 'POST', 'host/dates/remove'],
      [datesPick, 'POST', 'host/dates/pick'], [datesReopen, 'POST', 'host/dates/reopen'],
      [hostGet, 'GET', 'host'], [deleteParty, 'DELETE', ''],
    ]
    for (const [h, method, path] of table) {
      const url = path ? `${base(p.slug)}/${path}` : base(p.slug)
      const none = await h(request(url, { method, headers: {}, body: method === 'POST' ? {} : undefined }), slugCtx(p.slug))
      expect([path, none.status]).toEqual([path, 403])
      const bad = await h(request(url, { method, headers: { 'x-host-token': 'nope' }, body: method === 'POST' ? {} : undefined }), slugCtx(p.slug))
      expect([path, bad.status]).toEqual([path, 401])
    }
    expect((await sb.from('parties').select('id').eq('id', p.id)).data).toHaveLength(1)
  })
})

dbDescribe('cover upload and removal', () => {
  const upload = (slug: string, token: string, file?: File) => {
    const fd = new FormData()
    if (file) fd.set('cover', file)
    return cover(new Request(`http://localhost${base(slug)}/host/cover`, { method: 'POST', headers: link(token), body: fd }), slugCtx(slug))
  }
  const objects = async (id: string) => ((await sb.storage.from(COVER_BUCKET).list(id)).data ?? []).map((o) => o.name)

  // The app API is additive-only: the URL is still a JPEG (now the marked original,
  // `….r1.jpg`), with the variants stored beside it for the web pages.
  it('stores a re-encoded .jpg and its variants, then remove clears the row and every object', async () => {
    const p = await newParty()
    const res = await upload(p.slug, p.token, await png())
    expect(res.status).toBe(200)
    const url = (await partyBySlug(p.slug)).cover_image_url as string
    expect(url).toContain(`/${COVER_BUCKET}/${p.id}/cover-`)
    expect(url).toMatch(/\.r1\.jpg$/)
    expect(await objects(p.id)).toHaveLength(5)

    const rm = await call(coverRemove, p.slug, 'host/cover/remove', undefined, link(p.token))
    expect(rm.status).toBe(200)
    expect((await partyBySlug(p.slug)).cover_image_url).toBeNull()
    expect(await objects(p.id)).toEqual([])
  })

  it('refuses junk bytes and a missing file with 400 rejected', async () => {
    const p = await newParty()
    const junk = new File([new Uint8Array([1, 2, 3, 4])], 'x.png', { type: 'image/png' })
    for (const file of [junk, undefined]) {
      const res = await upload(p.slug, p.token, file)
      expect([res.status, (await res.json()).error]).toEqual([400, 'rejected'])
    }
    expect((await partyBySlug(p.slug)).cover_image_url).toBeNull()
  })
})

dbDescribe('POST /parties/[slug]/share', () => {
  it('logs link_shared with the app props on the party', async () => {
    const p = await newParty()
    const res = await call(share, p.slug, 'share', { channel: 'qr' }, link(p.token))
    expect(res.status).toBe(200)
    const ev = (await eventsOf(p.id)).filter((e) => e.name === 'link_shared')
    expect(ev).toHaveLength(1)
    expect(ev[0].props).toEqual({ channel: 'qr', surface: 'host', client: 'app' })
  })

  it('refuses a bad channel with an issue on channel, and logs nothing', async () => {
    const p = await newParty()
    const res = await call(share, p.slug, 'share', { channel: 'carrier-pigeon' }, link(p.token))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('invalid_request')
    expect(JSON.stringify(body.issues)).toContain('channel')
    expect((await eventsOf(p.id)).filter((e) => e.name === 'link_shared')).toHaveLength(0)
  })

  it('marks the "Pass it on" message with surface pass_on, and only that value', async () => {
    const p = await newParty()
    expect((await call(share, p.slug, 'share', { channel: 'whatsapp', surface: 'pass_on' }, link(p.token))).status).toBe(200)
    const ev = (await eventsOf(p.id)).filter((e) => e.name === 'link_shared')
    expect(ev.map((e) => e.props)).toEqual([{ channel: 'whatsapp', surface: 'pass_on', client: 'app' }])
    expect((await call(share, p.slug, 'share', { channel: 'copy', surface: 'guest' }, link(p.token))).status).toBe(400)
  })

  it('is 403 without the capability', async () => {
    const p = await newParty()
    const res = await call(share, p.slug, 'share', { channel: 'copy' }, link(newHostToken()))
    expect(res.status).toBe(403)
  })
})

dbDescribe('GET /parties/by-link', () => {
  const get = (headers: Record<string, string> = {}) => byLink(request('/api/app/v1/parties/by-link', { headers }), undefined as never)

  it('resolves a real link to its slug and title', async () => {
    const p = await newParty()
    const res = await get(link(p.token))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ slug: p.slug, title: 'App test party' })
  })

  it('is 403 for an unknown well-formed token', async () => {
    expect((await get(link(newHostToken()))).status).toBe(403)
  })

  it('is 401 for none and for a malformed one', async () => {
    expect((await get()).status).toBe(401)
    expect((await get(link('short'))).status).toBe(401)
  })
})

dbDescribe('Your turn next routes', () => {
  const over = () => new Date(Date.now() - 2 * 864e5).toISOString()

  it('pass-on, show-on-previous and next-party/hide run their ops with exact keys', async () => {
    const old = await newParty(null, { starts_at: over() })
    expect((await call(passOn, old.slug, 'host/pass-on', { pass_on: 'true' }, link(old.token))).status).toBe(200)
    expect((await partyBySlug(old.slug)).pass_on_at).not.toBeNull()

    const next = await newParty()
    await sb.from('parties').update({ continues_party_id: old.id, show_on_previous: true }).eq('id', next.id)
    expect((await call(showOnPrevious, next.slug, 'host/show-on-previous', { show_on_previous: 'false' }, link(next.token))).status).toBe(200)
    expect((await partyBySlug(next.slug)).show_on_previous).toBe(false)

    expect((await call(hideNext, old.slug, 'host/next-party/hide', { next_slug: next.slug }, link(old.token))).status).toBe(200)
    expect((await partyBySlug(next.slug)).continues_party_id).toBeNull()
    expect((await partyBySlug(old.slug)).pass_on_at).toBeNull()

    // An unknown key is a 400, and a refusal is a 400 with its message.
    expect((await call(passOn, old.slug, 'host/pass-on', { pass_on: 'true', party_id: next.id }, link(old.token))).status).toBe(400)
    const early = await newParty(null, { starts_at: new Date(Date.now() + 864e5).toISOString() })
    const res = await call(passOn, early.slug, 'host/pass-on', { pass_on: 'true' }, link(early.token))
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe('You can pass it on once the party is over.')
  })
})
