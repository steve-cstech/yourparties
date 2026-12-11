// Guests' food needs ("Have we got enough?"): the eight needs a guest can tick when
// replying, how they read, and the bring-list item that covers each.
//
// Client-safe and dependency-free: the RSVP form, the host dashboard and the Expo
// app (through Metro, see test/unit/app-shared-modules.test.ts) all share it. The
// keys must equal the items.covers and rsvps.dietary CHECKs in
// supabase/migrations/0039_enough.sql (test/unit/dietary.test.ts reads them back).
//
// A guest's ticks are host-only: they never ride on a guest-facing view-model.

/** The eight needs, in the order they are shown and stored. */
export const DIETARY_KEYS = [
  'vegetarian',
  'vegan',
  'gluten_free',
  'dairy_free',
  'nut_allergy',
  'halal',
  'kosher',
  'no_alcohol',
] as const

export type DietaryKey = (typeof DIETARY_KEYS)[number]

/** How each need reads on a checkbox or in the host's summary. */
export const DIETARY_LABELS: Record<DietaryKey, string> = {
  vegetarian: 'Vegetarian',
  vegan: 'Vegan',
  gluten_free: 'Gluten-free',
  dairy_free: 'Dairy-free',
  nut_allergy: 'Nut allergy',
  halal: 'Halal',
  kosher: 'Kosher',
  no_alcohol: 'No alcohol',
}

/** The bring-list item the host can add in one tap to cover each need. */
export const DIETARY_ITEM_NAMES: Record<DietaryKey, string> = {
  vegetarian: 'Vegetarian option',
  vegan: 'Vegan option',
  gluten_free: 'Gluten-free option',
  dairy_free: 'Dairy-free option',
  nut_allergy: 'Nut-free option',
  halal: 'Halal option',
  kosher: 'Kosher option',
  no_alcohol: 'Alcohol-free drinks',
}

/**
 * The needs that are special-category data (UK GDPR Article 9): a nut allergy is
 * health, halal and kosher are religious belief. A guest's tick agrees to share it
 * with the host only, so the item "Add to list" puts on the bring list (which every
 * guest sees) is never sized to how many ticked one of these: at a small party
 * "Kosher option ×1" all but names the guest.
 */
export const SENSITIVE_NEEDS: ReadonlySet<DietaryKey> = new Set<DietaryKey>(['nut_allergy', 'halal', 'kosher'])

/** How many of the need's item "Add to list" asks for, given how many coming ticked it. */
export function foodItemQty(need: DietaryKey, count: number): number {
  return SENSITIVE_NEEDS.has(need) ? 1 : count
}

/** The form value that clears every need (an absent field keeps what's stored). */
export const DIETARY_NONE = 'none'

// Every key joined, with room to spare; anything longer is refused unsplit.
const MAX_FIELD_CHARS = 200

export function isDietaryKey(value: string): value is DietaryKey {
  return (DIETARY_KEYS as readonly string[]).includes(value)
}

/**
 * Reads the one comma-joined form field the RSVP form sends (a repeated key would
 * be lost to formObject, and app bodies are strings only). Returns the needs
 * de-duplicated in DIETARY_KEYS order, `[]` for the literal 'none', or null when
 * the field is invalid: an unknown key, an empty entry, an empty field, or an
 * oversized one. An unknown key is refused rather than dropped, so a stale or
 * doctored form can't silently lose a guest's other ticks.
 */
export function parseDietaryField(field: string): DietaryKey[] | null {
  if (typeof field !== 'string' || field.length > MAX_FIELD_CHARS) return null
  const trimmed = field.trim()
  if (trimmed === DIETARY_NONE) return []
  if (trimmed === '') return null
  const picked = new Set<string>()
  for (const part of trimmed.split(',')) {
    const key = part.trim()
    if (!isDietaryKey(key)) return null
    picked.add(key)
  }
  return DIETARY_KEYS.filter((k) => picked.has(k))
}
