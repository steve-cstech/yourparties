import { describe, it, expect, beforeEach, vi } from 'vitest'

// Remove and report from the app (Milestone 4b): the 4a removeGuest op through its
// route adapter, and a host-guarded report that files through createReport.
// `after` runs its callback at once and keeps its promise (the report alert).
const h = vi.hoisted(() => ({ afters: [] as unknown[] }))
vi.mock('next/server', async (orig) => ({
  ...(await orig<typeof import('next/server')>()),
  after: (fn: () => unknown) => void h.afters.push(Promise.resolve(fn()).catch(() => undefined)),
}))

import { POST as removeGuest } from '@/app/api/app/v1/parties/[slug]/host/guests/remove/route'
import { POST as report } from '@/app/api/app/v1/parties/[slug]/host/report/route'
import { dbDescribe, newParty, request, rnd, sb, slugCtx } from './app-helpers'

const base = (slug: string) => `/api/app/v1/parties/${slug}/host`
const link = (token: string) => ({ 'x-host-token': token })
const call = (h: (r: Request, c: never) => Promise<Response>, slug: string, path: string, body: unknown, headers: Record<string, string>) =>
  h(request(`${base(slug)}/${path}`, { body, headers }), slugCtx(slug))

async function withGuest(extra: { kind?: string } = {}) {
  const p = await newParty(null, extra)
  const gt = 'guest-secret-' + rnd(12)
  const { data: rsvp } = await sb
    .from('rsvps')
    .insert({ party_id: p.id, guest_token: gt, guest_name: 'Sam', status: 'yes', party_size: 1 })
    .select('id')
    .single()
  return { ...p, gt, rsvpId: rsvp!.id as string }
}
const blocked = async (partyId: string, gt: string) =>
  ((await sb.from('party_guest_blocks').select('guest_token').eq('party_id', partyId).eq('guest_token', gt)).data ?? []).length > 0

dbDescribe('POST /parties/[slug]/host/guests/remove', () => {
  it("removes the guest's rows and blocks them", async () => {
    const p = await withGuest()
    const res = await call(removeGuest, p.slug, 'guests/remove', { rsvp_id: p.rsvpId }, link(p.token))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect((await sb.from('rsvps').select('id').eq('id', p.rsvpId)).data).toEqual([])
    expect(await blocked(p.id, p.gt)).toBe(true)
  })

  it("refuses a host-added song, another party's row, and a caller without the link", async () => {
    const p = await withGuest()
    const { data: song } = await sb.from('songs').insert({ party_id: p.id, title: 'Host pick', guest_token: null }).select('id').single()
    const hostAdded = await call(removeGuest, p.slug, 'guests/remove', { song_id: song!.id }, link(p.token))
    expect(hostAdded.status).toBe(400)
    expect((await hostAdded.json()).message).toBe('This was added by the host')

    const other = await withGuest()
    const cross = await call(removeGuest, p.slug, 'guests/remove', { rsvp_id: other.rsvpId }, link(p.token))
    expect(cross.status).toBe(400)
    expect((await sb.from('rsvps').select('id').eq('id', other.rsvpId)).data).toHaveLength(1)
    expect(await blocked(other.id, other.gt)).toBe(false)
    expect(await blocked(p.id, other.gt)).toBe(false)

    expect((await call(removeGuest, p.slug, 'guests/remove', { rsvp_id: p.rsvpId }, {})).status).toBe(403)
    expect((await sb.from('rsvps').select('id').eq('id', p.rsvpId)).data).toHaveLength(1)
  })
})

dbDescribe('POST /parties/[slug]/host/report', () => {
  beforeEach(() => {
    h.afters.length = 0
  })
  const reportsFor = async (slug: string) => (await sb.from('reports').select('reason, detail, photo_id').eq('party_slug', slug)).data ?? []

  it('files a report on this party and alerts the founders', async () => {
    const p = await withGuest()
    const res = await call(report, p.slug, 'report', { reason: 'harassment', detail: 'Guest: Sam' }, link(p.token))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(await reportsFor(p.slug)).toEqual([{ reason: 'harassment', detail: 'Guest: Sam', photo_id: null }])
    expect(h.afters).toHaveLength(1)
  })

  it("refuses another party's photo, and a caller without the link", async () => {
    const p = await withGuest()
    const other = await withGuest()
    const { data: photo } = await sb
      .from('photos')
      .insert({ party_id: other.id, guest_token: other.gt, image_url: 'https://example.com/x.jpg', added_by_name: 'Sam' })
      .select('id')
      .single()
    const res = await call(report, p.slug, 'report', { reason: 'other', photo_id: photo!.id }, link(p.token))
    expect(res.status).toBe(400)
    const denied = await call(report, p.slug, 'report', { reason: 'spam' }, {})
    expect(denied.status).toBe(403)
    expect(await reportsFor(p.slug)).toEqual([])
    expect(h.afters).toHaveLength(0)
  })

  // Last in the file: it spends the shared per-IP report budget (10 an hour).
  it('allows 10 reports an hour from one IP', async () => {
    const p = await withGuest()
    const statuses: number[] = []
    for (let i = 0; i < 12; i++) statuses.push((await call(report, p.slug, 'report', { reason: 'spam' }, link(p.token))).status)
    // Two reports above (one filed, one refused for the photo) already counted.
    expect(statuses.filter((s) => s === 200)).toHaveLength(8)
    expect(statuses.at(-1)).toBe(429)
  })
})
