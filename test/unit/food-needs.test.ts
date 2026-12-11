import { describe, expect, it } from 'vitest'
import { foodNeedsView } from '@/lib/food-needs'

// The host's "Food needs" summary: who ticked what, from the replies the host can
// see, and whether the list already has an item for it. Pure, so the dashboard
// (from its own filtered rows) and the host view (for the app) agree.
describe('foodNeedsView', () => {
  const r = (guest_name: string, dietary: string[], status: 'yes' | 'maybe' | 'no' = 'yes') => ({
    guest_name,
    status,
    dietary: dietary as never,
  })

  it('is null when nobody has ticked anything', () => {
    expect(foodNeedsView([], [])).toBeNull()
    expect(foodNeedsView([r('Sam', [])], [])).toBeNull()
    expect(foodNeedsView([{ guest_name: 'Old', status: 'yes' }], [])).toBeNull()
  })

  it('counts each need in key order with labels, names and the item it would add', () => {
    const view = foodNeedsView(
      [r('Sam', ['vegan', 'vegetarian']), r('Jo', ['vegetarian'], 'maybe'), r('Al', ['vegetarian'], 'no'), r('Bea', ['no_alcohol'])],
      [{ covers: 'no_alcohol' }, { covers: null }, {}],
    )
    expect(view).toEqual({
      needs: [
        { key: 'vegetarian', label: 'Vegetarian', count: 2, names: ['Sam', 'Jo'], itemName: 'Vegetarian option', itemQty: 2, covered: false, summary: 'Vegetarian ×2' },
        { key: 'vegan', label: 'Vegan', count: 1, names: ['Sam'], itemName: 'Vegan option', itemQty: 1, covered: false, summary: 'Vegan ×1' },
        { key: 'no_alcohol', label: 'No alcohol', count: 1, names: ['Bea'], itemName: 'Alcohol-free drinks', itemQty: 1, covered: true, summary: 'No alcohol ×1' },
      ],
      summary: 'Vegetarian ×2, Vegan ×1, No alcohol ×1',
    })
  })

  it('ignores anything that is not one of the eight keys', () => {
    expect(foodNeedsView([r('Sam', ['meat'])], [])).toBeNull()
  })
})
