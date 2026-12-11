import { describe, it, expect } from 'vitest'
import { ruledSeedItemsFor, seedItemsFor, TEMPLATE_ORDER, TEMPLATE_LABELS } from '@/lib/templates'
import { TEMPLATE_KEYS, appCreatePartyInput } from '@/lib/validation'
import { isPerGuestsRule } from '@/lib/enough'

// The template key set is duplicated in four places — the DB CHECK
// (0012_guest_experience.sql), src/lib/types.ts, TEMPLATE_ORDER here, and
// TEMPLATE_KEYS in validation.ts. Everything except the DB CHECK is asserted below;
// a key that exists in one place and not another is a silent 500 at create time.
describe('template key sync', () => {
  it('TEMPLATE_ORDER covers exactly the zod/type key set', () => {
    expect([...TEMPLATE_ORDER].sort()).toEqual([...TEMPLATE_KEYS].sort())
  })
  it('has a label for every ordered key and no duplicates', () => {
    expect(new Set(TEMPLATE_ORDER).size).toBe(TEMPLATE_ORDER.length)
    for (const key of TEMPLATE_ORDER) expect(TEMPLATE_LABELS[key]).toBeTruthy()
  })
  it('puts the empty starter last (the create form defaults to the first entry)', () => {
    expect(TEMPLATE_ORDER[TEMPLATE_ORDER.length - 1]).toBe('custom')
  })
})

describe('seedItemsFor', () => {
  it('returns no items for custom', () => {
    expect(seedItemsFor('custom')).toEqual([])
  })

  it('seeds EVERY non-empty template with positive quantities and unique sort order', () => {
    for (const key of TEMPLATE_ORDER) {
      if (key === 'custom') continue
      const items = seedItemsFor(key)
      expect(items.length, `${key} has no seed items`).toBeGreaterThan(0)
      for (const item of items) {
        expect(item.name, `${key} item name`).toBeTruthy()
        // qty_needed <= 0 makes `remaining` meaningless (it's qty_needed - claims).
        expect(item.qty_needed, `${key} / ${item.name}`).toBeGreaterThan(0)
      }
      const sorts = items.map((i) => i.sort)
      expect(new Set(sorts).size, `${key} sort values`).toBe(sorts.length)
    }
  })
})

// "Have we got enough?": template items can carry "one for every N guests", which
// insertParty sizes to the host's rough headcount and the dashboard keeps in step
// with replies. A rule must be a valid items.per_guests (the CHECK in 0039).
describe('template rules', () => {
  it('every rule is a whole number of guests within the column bounds', () => {
    for (const key of TEMPLATE_ORDER) {
      for (const item of ruledSeedItemsFor(key)) {
        if (item.per_guests === undefined) continue
        expect(isPerGuestsRule(item.per_guests), `${key} / ${item.name}`).toBe(true)
      }
    }
  })
  it('gives the everyday occasions sensible rules', () => {
    const bbq = Object.fromEntries(ruledSeedItemsFor('bbq').map((i) => [i.name, i.per_guests]))
    expect(bbq.Burgers).toBe(1)
    expect(bbq.Buns).toBe(1)
    const house = Object.fromEntries(ruledSeedItemsFor('house_party').map((i) => [i.name, i.per_guests]))
    expect(house.Ice).toBe(10)
    // A one-off item (the cake, the card) has no rule.
    expect(ruledSeedItemsFor('birthday').find((i) => i.name === 'Cake')?.per_guests).toBeUndefined()
  })
  it('seedItemsFor keeps its old shape, without the rule', () => {
    for (const key of TEMPLATE_ORDER) {
      for (const item of seedItemsFor(key)) expect(Object.keys(item).sort()).toEqual(['name', 'qty_needed', 'sort'])
    }
  })
  it('gives every non-empty template at least one rule', () => {
    for (const key of TEMPLATE_ORDER) {
      if (key === 'custom') continue
      expect(ruledSeedItemsFor(key).some((i) => i.per_guests !== undefined), key).toBe(true)
    }
  })
})

// Older app builds still send the retired template and a `kind`.
describe('appCreatePartyInput', () => {
  it('reads the retired template as custom', () => {
    const r = appCreatePartyInput.safeParse({ title: 'Office do', template_key: 'secret_santa', kind: 'secret_santa' })
    expect(r.success && r.data.template_key).toBe('custom')
    expect(r.success && 'kind' in r.data).toBe(false)
  })
  it('still refuses an unknown template', () => {
    expect(appCreatePartyInput.safeParse({ title: 'x', template_key: 'nope' }).success).toBe(false)
  })
})
