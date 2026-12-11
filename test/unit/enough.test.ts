import { describe, expect, it } from 'vitest'
import { enoughFor, suggestedQty, type EnoughItem } from '@/lib/enough'

describe('suggestedQty', () => {
  it('is one for every N guests, rounded up', () => {
    expect(suggestedQty(1, 24)).toBe(24)
    expect(suggestedQty(10, 24)).toBe(3)
    expect(suggestedQty(10, 20)).toBe(2)
    expect(suggestedQty(4, 1)).toBe(1)
  })

  it('is never below one', () => {
    expect(suggestedQty(10, 0)).toBe(1)
    expect(suggestedQty(1, -3)).toBe(1)
  })

  it('treats a bad rule or headcount as no information (one)', () => {
    expect(suggestedQty(0, 10)).toBe(1)
    expect(suggestedQty(Number.NaN, 10)).toBe(1)
    expect(suggestedQty(5, Number.NaN)).toBe(1)
  })
})

const item = (over: Partial<EnoughItem> = {}): EnoughItem => ({
  id: 'i1', name: 'Burgers', qty_needed: 10, perGuests: 1, claimed: 0, ...over,
})

describe('enoughFor', () => {
  it('proposes the new amount for each ruled item that no longer matches', () => {
    const items = [
      item(),
      item({ id: 'i2', name: 'Ice', qty_needed: 2, perGuests: 10 }),
      item({ id: 'i3', name: 'Buns', qty_needed: 24, perGuests: 1 }), // already right
    ]
    expect(enoughFor(items, 24)).toEqual([
      { itemId: 'i1', name: 'Burgers', from: 10, to: 24 },
      { itemId: 'i2', name: 'Ice', from: 2, to: 3 },
    ])
  })

  it('leaves items with no rule alone', () => {
    expect(enoughFor([item({ perGuests: null }), item({ perGuests: undefined })], 24)).toEqual([])
  })

  it('proposes a smaller amount when fewer are coming', () => {
    expect(enoughFor([item({ qty_needed: 30 })], 12)).toEqual([
      { itemId: 'i1', name: 'Burgers', from: 30, to: 12 },
    ])
  })

  it('never proposes less than guests have already claimed', () => {
    expect(enoughFor([item({ qty_needed: 30, claimed: 20 })], 12)).toEqual([
      { itemId: 'i1', name: 'Burgers', from: 30, to: 20 },
    ])
    // The floor can make the proposal a no-op, which isn't a proposal at all.
    expect(enoughFor([item({ qty_needed: 20, claimed: 20 })], 12)).toEqual([])
  })

  it('says nothing while nobody is coming yet', () => {
    expect(enoughFor([item()], 0)).toEqual([])
  })

  it('ignores a rule outside 1..1000 (as the DB CHECK would refuse it)', () => {
    expect(enoughFor([item({ perGuests: 0 })], 24)).toEqual([])
    expect(enoughFor([item({ perGuests: 1001 })], 24)).toEqual([])
    expect(enoughFor([item({ perGuests: 2.5 })], 24)).toEqual([])
  })
})
