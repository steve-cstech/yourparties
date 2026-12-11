import { describe, expect, it } from 'vitest'
import { enoughHeadcount, enoughView } from '@/lib/enough-view'
import { sumGoing } from '@/lib/attendance'

const rsvps = [
  { status: 'yes' as const, party_size: 3 },
  { status: 'yes' as const, party_size: 1 },
  { status: 'maybe' as const, party_size: 4 },
  { status: 'no' as const, party_size: 2 },
]

const item = (over: Record<string, unknown> = {}) => ({
  id: 'i1',
  name: 'Burgers',
  qty_needed: 2,
  perGuests: 1 as number | null,
  claims: [] as { qty: number }[],
  ...over,
})

describe('enoughHeadcount', () => {
  // The same number the host sees on the "going" tile: going replies plus their
  // plus-ones; maybes and can't-gos don't count.
  it('is the dashboard\'s going count, plus-ones included', () => {
    expect(enoughHeadcount(rsvps)).toBe(4)
    expect(enoughHeadcount(rsvps)).toBe(sumGoing(rsvps))
  })
})

describe('enoughView', () => {
  it('proposes the ruled items that no longer match, with labels, for the going count', () => {
    const view = enoughView(
      [
        item(),
        item({ id: 'i2', name: 'Ice', qty_needed: 2, perGuests: 10 }), // 4 coming → 1
        item({ id: 'i3', name: 'Cake', qty_needed: 1, perGuests: null }),
      ],
      rsvps,
      2, // a rough headcount below the going count: sized to who's coming
    )
    expect(view).toEqual({
      headcount: 4,
      sizedFor: 4,
      headcountLabel: '4 coming',
      changes: [
        { itemId: 'i1', name: 'Burgers', from: 2, to: 4, label: 'Burgers 2 → 4' },
        { itemId: 'i2', name: 'Ice', from: 2, to: 1, label: 'Ice 2 → 1' },
      ],
      summary: '4 coming. Burgers 2 → 4, Ice 2 → 1',
    })
  })

  it('never proposes below what guests have claimed', () => {
    const view = enoughView([item({ qty_needed: 9, claims: [{ qty: 5 }, { qty: 2 }] })], rsvps, 1)
    expect(view?.changes).toEqual([{ itemId: 'i1', name: 'Burgers', from: 9, to: 7, label: 'Burgers 9 → 7' }])
  })

  it('is null when nothing would change or nobody is coming', () => {
    expect(enoughView([item({ qty_needed: 4 })], rsvps)).toBeNull()
    expect(enoughView([item()], [{ status: 'maybe', party_size: 3 }])).toBeNull()
    expect(enoughView([], rsvps)).toBeNull()
  })

  it('says "1 coming" for one', () => {
    expect(enoughView([item({ qty_needed: 0 })], [{ status: 'yes', party_size: 1 }])?.headcountLabel).toBe('1 coming')
  })

  // A template list is sized to the host's rough headcount at birth, and early
  // replies are few: the list must not be proposed down to the first reply.
  it("sizes to the rough headcount until more are coming, so early replies propose no cuts", () => {
    const one = [{ status: 'yes' as const, party_size: 1 }]
    const sized = [
      item({ qty_needed: 30 }),
      item({ id: 'i2', name: 'Charcoal', qty_needed: 3, perGuests: 10 }),
    ]
    expect(enoughView(sized, one, 30)).toBeNull()
    // The host lowers the rough headcount: the list follows it, said in the label.
    expect(enoughView(sized, one, 20)).toEqual({
      headcount: 1,
      sizedFor: 20,
      headcountLabel: '1 coming, about 20 expected',
      changes: [
        { itemId: 'i1', name: 'Burgers', from: 30, to: 20, label: 'Burgers 30 → 20' },
        { itemId: 'i2', name: 'Charcoal', from: 3, to: 2, label: 'Charcoal 3 → 2' },
      ],
      summary: '1 coming, about 20 expected. Burgers 30 → 20, Charcoal 3 → 2',
    })
    // More coming than expected: sized to who's coming.
    const many = [{ status: 'yes' as const, party_size: 34 }]
    expect(enoughView(sized, many, 30)?.changes.map((c) => c.label)).toEqual(['Burgers 30 → 34', 'Charcoal 3 → 4'])
    // ...and back down to the estimate, never below it, when some drop out.
    expect(enoughView([item({ qty_needed: 34 })], [{ status: 'yes', party_size: 25 }], 30)?.changes.map((c) => c.to)).toEqual([30])
  })

  // With no rough headcount the template's own amounts are the host's guess, so a
  // reply only ever proposes more, never a cut down to the first few replies.
  it('with no rough headcount proposes increases only', () => {
    const list = [item({ qty_needed: 10 }), item({ id: 'i2', name: 'Cups', qty_needed: 2 })]
    for (const est of [null, undefined, 0]) {
      expect(enoughView(list, [{ status: 'yes', party_size: 1 }], est)).toBeNull()
      expect(enoughView(list, rsvps, est)?.changes.map((c) => c.label)).toEqual(['Cups 2 → 4'])
    }
  })
})
