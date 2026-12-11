import { describe, it, expect } from 'vitest'
import { bringingPhrase, myClaimedItems } from '@/lib/claims-text'
import { tabIndexForKey } from '@/components/tab-keys'
import type { ItemView } from '@/lib/types'

describe('bringingPhrase', () => {
  it('renders one multi-qty claim as "qty item"', () => {
    expect(bringingPhrase([{ item: 'Burgers', qty: 12 }])).toBe('12 burgers')
  })
  it('renders a qty-1 claim as the bare item name, never "1 burgers"', () => {
    expect(bringingPhrase([{ item: 'Charcoal', qty: 1 }])).toBe('charcoal')
    expect(bringingPhrase([{ item: 'Pudding', qty: 1 }])).not.toContain('1')
  })
  it('joins several claims with ", " and " and " before the last', () => {
    expect(
      bringingPhrase([
        { item: 'Burgers', qty: 12 },
        { item: 'Pudding', qty: 1 },
      ]),
    ).toBe('12 burgers and pudding')
    expect(
      bringingPhrase([
        { item: 'Buns', qty: 10 },
        { item: 'Burgers', qty: 12 },
        { item: 'Pudding', qty: 1 },
      ]),
    ).toBe('10 buns, 12 burgers and pudding')
  })
  it('lower-cases item names whatever the host typed', () => {
    expect(bringingPhrase([{ item: 'BBQ Buns', qty: 2 }])).toBe('2 bbq buns')
  })
  it('returns an empty string for no claims', () => {
    expect(bringingPhrase([])).toBe('')
  })
})

describe('myClaimedItems', () => {
  const item = (name: string, claims: { qty: number; mine: boolean }[]): ItemView => ({
    id: name,
    name,
    icon: null,
    qty_needed: 20,
    remaining: 0,
    claims: claims.map((c, i) => ({ id: `${name}-${i}`, guest_name: 'G', ...c })),
  })
  it('keeps only the caller’s claims, in list order', () => {
    expect(
      myClaimedItems([
        item('Buns', [{ qty: 8, mine: false }]),
        item('Burgers', [{ qty: 4, mine: false }, { qty: 2, mine: true }]),
        item('Ice', [{ qty: 1, mine: true }]),
      ]),
    ).toEqual([
      { item: 'Burgers', qty: 2 },
      { item: 'Ice', qty: 1 },
    ])
  })
})

describe('tabIndexForKey', () => {
  it('wraps arrows and jumps with Home/End', () => {
    expect(tabIndexForKey('ArrowRight', 2, 3)).toBe(0)
    expect(tabIndexForKey('ArrowLeft', 0, 3)).toBe(2)
    expect(tabIndexForKey('Home', 2, 3)).toBe(0)
    expect(tabIndexForKey('End', 0, 3)).toBe(2)
    expect(tabIndexForKey('Enter', 1, 3)).toBe(-1)
  })

  it('takes up/down only on a vertical tablist', () => {
    expect(tabIndexForKey('ArrowDown', 2, 3, true)).toBe(0)
    expect(tabIndexForKey('ArrowUp', 0, 3, true)).toBe(2)
    expect(tabIndexForKey('ArrowDown', 0, 4, true)).toBe(1)
    // Horizontal: up/down are not tab keys, so the page can still scroll.
    expect(tabIndexForKey('ArrowDown', 0, 4)).toBe(-1)
    expect(tabIndexForKey('ArrowUp', 0, 4, false)).toBe(-1)
  })
})
