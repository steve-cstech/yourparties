import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  DIETARY_KEYS,
  DIETARY_ITEM_NAMES,
  DIETARY_LABELS,
  isDietaryKey,
  parseDietaryField,
} from '@/lib/dietary'

describe('dietary keys', () => {
  it('are the eight needs, each with a label and an item name', () => {
    expect(DIETARY_KEYS).toEqual([
      'vegetarian', 'vegan', 'gluten_free', 'dairy_free',
      'nut_allergy', 'halal', 'kosher', 'no_alcohol',
    ])
    for (const k of DIETARY_KEYS) {
      expect(DIETARY_LABELS[k].length).toBeGreaterThan(0)
      expect(DIETARY_ITEM_NAMES[k].length).toBeGreaterThan(0)
    }
    expect(DIETARY_LABELS.gluten_free).toBe('Gluten-free')
    expect(DIETARY_ITEM_NAMES.vegetarian).toBe('Vegetarian option')
  })

  it('isDietaryKey accepts only the eight', () => {
    expect(isDietaryKey('vegan')).toBe(true)
    expect(isDietaryKey('Vegan')).toBe(false)
    expect(isDietaryKey('toString')).toBe(false)
    expect(isDietaryKey('')).toBe(false)
  })
})

describe('parseDietaryField', () => {
  it('reads a comma-joined field into the canonical order, de-duplicated', () => {
    expect(parseDietaryField('vegan,vegetarian')).toEqual(['vegetarian', 'vegan'])
    expect(parseDietaryField(' halal , halal,nut_allergy ')).toEqual(['nut_allergy', 'halal'])
    expect(parseDietaryField('no_alcohol')).toEqual(['no_alcohol'])
    expect(parseDietaryField(DIETARY_KEYS.join(','))).toEqual([...DIETARY_KEYS])
  })

  it("reads the literal 'none' as clearing every need", () => {
    expect(parseDietaryField('none')).toEqual([])
    expect(parseDietaryField(' none ')).toEqual([])
  })

  it('refuses an unknown key rather than dropping it (null = invalid)', () => {
    expect(parseDietaryField('vegan,pescatarian')).toBeNull()
    expect(parseDietaryField('VEGAN')).toBeNull()
    expect(parseDietaryField('none,vegan')).toBeNull()
    expect(parseDietaryField('__proto__')).toBeNull()
  })

  it("refuses an empty field and empty entries ('none' is the one way to clear)", () => {
    expect(parseDietaryField('')).toBeNull()
    expect(parseDietaryField('  ')).toBeNull()
    expect(parseDietaryField('vegan,,halal')).toBeNull()
    expect(parseDietaryField('vegan,')).toBeNull()
  })

  it('refuses an oversized field before splitting it', () => {
    expect(parseDietaryField('vegan,'.repeat(100) + 'vegan')).toBeNull()
  })

  it('refuses anything that is not a string', () => {
    expect(parseDietaryField(undefined as unknown as string)).toBeNull()
    expect(parseDietaryField(['vegan'] as unknown as string)).toBeNull()
  })
})

// The key list lives in three places: this module and two CHECKs in the migration
// (items.covers and rsvps.dietary). A key missing from either CHECK is a silent
// write failure (zod says yes, Postgres says no), so read the migration back.
describe('dietary CHECK sync (0039_enough.sql)', () => {
  const sql = readFileSync(
    fileURLToPath(new URL('../../supabase/migrations/0039_enough.sql', import.meta.url)),
    'utf8',
  )
  const keysIn = (list: string | undefined) =>
    (list?.match(/'[a-z_]+'/g) ?? []).map((s) => s.replace(/'/g, ''))

  it('items.covers allows exactly DIETARY_KEYS', () => {
    const m = sql.match(/covers in \(([^)]*)\)/)
    expect(m, 'could not find the items.covers CHECK').toBeTruthy()
    expect(keysIn(m?.[1]).sort()).toEqual([...DIETARY_KEYS].sort())
  })

  it('rsvps.dietary allows exactly DIETARY_KEYS', () => {
    const m = sql.match(/dietary <@ array\[([^\]]*)\]/)
    expect(m, 'could not find the rsvps.dietary CHECK').toBeTruthy()
    expect(keysIn(m?.[1]).sort()).toEqual([...DIETARY_KEYS].sort())
  })
})
