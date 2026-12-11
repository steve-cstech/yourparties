import { describe, it, expect } from 'vitest'
import { summarise, parseArgs, isLocalUrl } from '../../scripts/real-parties-core.mjs'

const T0 = '2026-12-01T10:00:00.000Z'
const day = (n: number) => new Date(Date.parse(T0) + n * 86400e3).toISOString()
const ev = (
  name: string,
  party_id: string,
  guest_token: string | null,
  props: Record<string, unknown> = {},
  created_at = T0,
) => ({
  name,
  party_id,
  guest_token,
  props,
  created_at,
})

const parties = [
  { id: 'A', guest_slug: 'aaaa', created_at: T0, pass_on_at: day(3), origin_party_id: null },
  { id: 'B', guest_slug: 'bbbb', created_at: day(1), pass_on_at: null, origin_party_id: null },
]
const created = [
  ev('party_created', 'A', null, { ref: 'friends', signed_in: true }),
  ev('party_created', 'B', null, { signed_in: false }),
]

describe('summarise', () => {
  it('counts distinct viewers, not page loads', () => {
    const events = [
      ev('guest_viewed', 'A', 'g1'),
      ev('guest_viewed', 'A', 'g1'),
      ev('guest_viewed', 'A', 'g1'),
      ev('guest_viewed', 'A', 'g2'),
    ]
    const { rows } = summarise({ parties, created, events, conversions: [] })
    expect(rows.find((r) => r.slug === 'aaaa')!.viewers).toBe(2)
    expect(rows.find((r) => r.slug === 'bbbb')!.viewers).toBe(0)
  })

  it("takes each guest's latest reply, so a changed answer counts once", () => {
    const events = [
      ev('guest_rsvped', 'A', 'g1', { status: 'maybe' }, day(0)),
      ev('guest_rsvped', 'A', 'g1', { status: 'yes' }, day(1)),
      ev('guest_rsvped', 'A', 'g2', { status: 'no' }, day(0)),
    ]
    const { rows } = summarise({ parties, created, events, conversions: [] })
    expect(rows.find((r) => r.slug === 'aaaa')!.replies).toEqual({ yes: 1, maybe: 0, no: 1 })
  })

  it('counts distinct guests who claimed, added a song or voted', () => {
    const events = [
      ev('guest_claimed', 'A', 'g1'),
      ev('guest_claimed', 'A', 'g1'),
      ev('song_added', 'A', 'g2'),
      ev('song_added', 'A', 'g3'),
      ev('date_voted', 'A', 'g4'),
    ]
    const a = summarise({ parties, created, events, conversions: [] }).rows.find((r) => r.slug === 'aaaa')!
    expect([a.claimed, a.songs, a.voted]).toEqual([1, 2, 1])
  })

  it('counts distinct guests who clicked make-your-own, split by surface', () => {
    const events = [
      ev('cta_clicked', 'A', 'g1', { surface: 'sticky' }),
      ev('cta_clicked', 'A', 'g1', { surface: 'sticky' }),
      ev('cta_clicked', 'A', 'g1', { surface: 'recap' }),
      ev('cta_clicked', 'A', 'g2', { surface: 'peak_intent' }),
    ]
    const a = summarise({ parties, created, events, conversions: [] }).rows.find((r) => r.slug === 'aaaa')!
    expect(a.clicked).toBe(2)
    expect(a.clickedBySurface).toEqual({ sticky: 1, recap: 1, peak_intent: 1 })
  })

  it('reports recap viewers and whether Pass it on was switched on and shared', () => {
    const events = [
      ev('recap_viewed', 'A', 'g1'),
      ev('recap_viewed', 'A', 'g1'),
      ev('link_shared', 'A', null, { surface: 'pass_on', channel: 'whatsapp' }),
      ev('link_shared', 'B', null, { surface: 'host', channel: 'copy' }),
    ]
    const { rows } = summarise({ parties, created, events, conversions: [] })
    const a = rows.find((r) => r.slug === 'aaaa')!
    const b = rows.find((r) => r.slug === 'bbbb')!
    expect([a.recapViewers, a.passOnOn, a.passOnShared]).toEqual([1, true, 1])
    expect([b.passOnOn, b.passOnShared]).toEqual([false, 0])
  })

  it('reads the ref tag and signed-in flag from party_created, and leaves them blank when absent', () => {
    const { rows } = summarise({ parties, created, events: [], conversions: [] })
    expect(rows.find((r) => r.slug === 'aaaa')!).toMatchObject({ ref: 'friends', signedIn: true })
    expect(rows.find((r) => r.slug === 'bbbb')!).toMatchObject({ ref: null, signedIn: false })
  })

  it("lists credited children with days from the guest's first view, with no 30-day window", () => {
    const events = [
      ev('guest_viewed', 'A', 'g1', {}, day(0)),
      ev('guest_viewed', 'A', 'g1', {}, day(2)),
    ]
    const conversions = [
      { name: 'guest_to_host_converted', party_id: 'C', guest_token: 'g1', origin_party_id: 'A', created_at: day(45) },
      { name: 'guest_to_host_converted', party_id: 'D', guest_token: 'gX', origin_party_id: 'A', created_at: day(5) },
    ]
    const a = summarise({ parties, created, events, conversions }).rows.find((r) => r.slug === 'aaaa')!
    // Oldest first; a converter whose view we can't find has no day count.
    expect(a.children).toEqual([
      { party_id: 'D', days: null },
      { party_id: 'C', days: 45 },
    ])
  })

  it('marks a listed party that was itself credited to another listed party', () => {
    const ps = [...parties, { id: 'C', guest_slug: 'cccc', created_at: day(4), pass_on_at: null, origin_party_id: 'A' }]
    const { rows } = summarise({ parties: ps, created, events: [], conversions: [] })
    expect(rows.find((r) => r.slug === 'cccc')!.childOf).toBe('aaaa')
    expect(rows.find((r) => r.slug === 'aaaa')!.childOf).toBe(null)
  })

  it('adds a totals line across the listed parties', () => {
    const events = [
      ev('guest_viewed', 'A', 'g1'),
      ev('guest_viewed', 'B', 'h1'),
      ev('guest_viewed', 'B', 'h2'),
      ev('cta_clicked', 'B', 'h1', { surface: 'sticky' }),
      ev('guest_rsvped', 'B', 'h1', { status: 'yes' }),
    ]
    const conversions = [
      { name: 'guest_to_host_converted', party_id: 'C', guest_token: 'h1', origin_party_id: 'B', created_at: day(9) },
    ]
    const { totals } = summarise({ parties, created, events, conversions })
    expect(totals).toMatchObject({ parties: 2, viewers: 3, clicked: 1, children: 1, replies: { yes: 1, maybe: 0, no: 0 } })
  })
})

describe('parseArgs', () => {
  it('needs --since as a date', () => {
    expect(() => parseArgs([])).toThrow(/--since/)
    expect(() => parseArgs(['--since', 'soon'])).toThrow(/--since/)
  })

  it('reads --since, --exclude and --remote', () => {
    expect(parseArgs(['--since', '2026-11-27T09:00:00Z', '--exclude', 'aaaa,bbbb', '--remote'])).toEqual({
      since: '2026-11-27T09:00:00.000Z',
      exclude: ['aaaa', 'bbbb'],
      remote: true,
      json: false,
    })
  })
})

describe('isLocalUrl', () => {
  it('accepts only this machine', () => {
    expect(isLocalUrl('http://127.0.0.1:54321')).toBe(true)
    expect(isLocalUrl('http://localhost:54321')).toBe(true)
    expect(isLocalUrl('https://abcd.supabase.co')).toBe(false)
  })
})
