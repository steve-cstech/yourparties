import { describe, it, expect } from 'vitest'
import { hasContributed } from '@/lib/guest-contribution'
import type { ItemView, RsvpView, SongView } from '@/lib/types'
import type { DateVoteGuestView } from '@/lib/date-vote'

const rsvp = (over: Partial<RsvpView> = {}): RsvpView => ({
  id: 'r1',
  guest_name: 'Sam',
  status: 'yes',
  party_size: 1,
  mine: false,
  ...over,
})

const item = (claims: { mine: boolean }[] = []): ItemView => ({
  id: 'i1',
  name: 'Burgers',
  qty_needed: 10,
  remaining: 10,
  icon: null,
  claims: claims.map((c, n) => ({ id: `c${n}`, guest_name: 'Sam', qty: 1, mine: c.mine })),
})

const song = (mine: boolean): SongView => ({
  id: 's1',
  title: 'Dancing Queen',
  artist: null,
  added_by_name: 'Sam',
  mine,
})

const vote = (myOptionIds: string[]): DateVoteGuestView => ({
  state: 'open',
  options: [],
  pickedOptionId: null,
  votersHidden: false,
  myOptionIds,
  voterCount: 0,
  timeZone: 'Europe/London',
})

const none = { rsvps: [], items: [], songs: [], dateVote: null }

describe('hasContributed (earn the ask: a guest has done something before we invite them to host)', () => {
  it('is false for a guest who has done nothing, whatever others have done', () => {
    expect(
      hasContributed({
        rsvps: [rsvp({ mine: false })],
        items: [item([{ mine: false }])],
        songs: [song(false)],
        dateVote: vote([]),
      }),
    ).toBe(false)
    expect(hasContributed(none)).toBe(false)
  })

  it('counts a reply', () => {
    expect(hasContributed({ ...none, rsvps: [rsvp({ mine: true })] })).toBe(true)
  })

  it("counts a reply of \"can't go\"", () => {
    expect(hasContributed({ ...none, rsvps: [rsvp({ mine: true, status: 'no' })] })).toBe(true)
  })

  it('counts a claim made without replying', () => {
    expect(hasContributed({ ...none, items: [item([{ mine: false }, { mine: true }])] })).toBe(true)
  })

  it('counts a song added without replying', () => {
    expect(hasContributed({ ...none, songs: [song(false), song(true)] })).toBe(true)
  })

  it('counts a date vote on a Find-the-date party', () => {
    expect(hasContributed({ ...none, dateVote: vote(['o1']) })).toBe(true)
  })
})
