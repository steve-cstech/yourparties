import type { HostView } from '../../src/lib/app-api-types'

// A HostView as the API returns it: two guests share the name "Sam" but have
// different guestKeys, so the dashboard must show them as two rows.
export function hostViewFixture(over: Partial<HostView> = {}): HostView {
  return {
    slug: 'abcdefghij',
    templateKey: 'bbq',
    guestUrl: 'https://example.test/p/abcdefghij',
    details: { title: 'Summer BBQ' } as HostView['details'],
    whenLabel: 'Sat 8 Aug, 6pm',
    whenRelative: 'in 9 days',
    startsAtInput: '2026-08-08T18:00',
    costLabel: null,
    perPersonLabel: null,
    items: [
      {
        id: 'item-1',
        name: 'Burgers',
        qty_needed: 4,
        remaining: 2,
        icon: null,
        claims: [{ id: 'claim-1', guest_name: 'Sam', qty: 2, mine: false, guestKey: 'key-sam-1' }],
      },
      { id: 'item-2', name: 'Ice', qty_needed: 1, remaining: 0, icon: 'ice', claims: [] },
    ],
    rsvps: [
      { id: 'rsvp-1', guest_name: 'Sam', status: 'yes', party_size: 2, mine: false, guestKey: 'key-sam-1' },
      { id: 'rsvp-2', guest_name: 'Sam', status: 'maybe', party_size: 1, mine: false, guestKey: 'key-sam-2' },
      { id: 'rsvp-3', guest_name: 'Alex', status: 'no', party_size: 1, mine: false, guestKey: 'key-alex' },
    ],
    songs: [{ id: 'song-1', title: 'Dancing Queen', artist: 'ABBA', added_by_name: 'Sam', mine: false, guestKey: 'key-sam-1' }],
    photos: [],
    announcements: [{ id: 'ann-1', body: 'Bring a jumper', whenLabel: 'Today, 9:00' }],
    spotify: { playlistUrl: null, syncedLabel: null },
    account: { kind: 'owned' } as HostView['account'],
    isOver: false,
    remindNextYear: null,
    ...over,
  }
}
