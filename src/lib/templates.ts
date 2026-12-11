import type { TemplateKey } from './types'

export interface TemplateItem {
  name: string
  qty_needed: number
  sort: number
}

export interface RuledTemplateItem extends TemplateItem {
  // "One for every N guests" (items.per_guests). insertParty sizes the item to the
  // host's rough headcount with it and stores it, so the dashboard can keep the
  // amount in step with replies. Absent = a one-off (the cake, the card).
  per_guests?: number
}

// Hardcoded bring-list seeds (no table). Quantities matter: remaining is
// qty_needed - SUM(claims.qty), so a missing/zero default makes the math meaningless.
// Every key here must also exist in the parties.template_key CHECK
// (0012_guest_experience.sql), TEMPLATE_ORDER below, and TEMPLATE_LABELS — a unit
// test asserts the three can't drift.
// qty_needed is the amount when the host gives no headcount; per_guests sizes it
// when they do. The rules are a starting point the host edits.
const TEMPLATES: Record<Exclude<TemplateKey, 'custom'>, RuledTemplateItem[]> = {
  bbq: [
    { name: 'Burgers', qty_needed: 10, sort: 0, per_guests: 1 },
    { name: 'Buns', qty_needed: 10, sort: 1, per_guests: 1 },
    { name: 'Charcoal', qty_needed: 1, sort: 2, per_guests: 10 },
    { name: 'Drinks', qty_needed: 12, sort: 3, per_guests: 1 },
  ],
  birthday: [
    { name: 'Cake', qty_needed: 1, sort: 0 },
    { name: 'Candles', qty_needed: 1, sort: 1 },
    { name: 'Cups', qty_needed: 20, sort: 2, per_guests: 1 },
    { name: 'Drinks', qty_needed: 12, sort: 3, per_guests: 1 },
  ],
  bring_a_dish: [
    { name: 'Starter', qty_needed: 3, sort: 0, per_guests: 4 },
    { name: 'Main', qty_needed: 3, sort: 1, per_guests: 4 },
    { name: 'Dessert', qty_needed: 3, sort: 2, per_guests: 4 },
    { name: 'Drinks', qty_needed: 12, sort: 3, per_guests: 1 },
  ],
  // The UK occasion starters (Phase 1B). Deliberately generic quantities: they're
  // a starting point the host edits, not a shopping list. Bonfire night has no
  // fireworks entry — the host's call, not ours to nudge.
  house_party: [
    { name: 'Cups', qty_needed: 20, sort: 0, per_guests: 1 },
    { name: 'Ice', qty_needed: 2, sort: 1, per_guests: 10 },
    { name: 'Mixers', qty_needed: 6, sort: 2, per_guests: 3 },
    { name: 'Crisps', qty_needed: 4, sort: 3, per_guests: 5 },
  ],
  dinner_party: [
    { name: 'Starter', qty_needed: 3, sort: 0, per_guests: 4 },
    { name: 'Main', qty_needed: 3, sort: 1, per_guests: 4 },
    { name: 'Dessert', qty_needed: 3, sort: 2, per_guests: 4 },
    { name: 'Wine', qty_needed: 4, sort: 3, per_guests: 2 },
  ],
  games_night: [
    { name: 'Snacks', qty_needed: 4, sort: 0, per_guests: 3 },
    { name: 'Drinks', qty_needed: 12, sort: 1, per_guests: 1 },
    { name: 'Pizza', qty_needed: 4, sort: 2, per_guests: 3 },
    { name: 'Board games', qty_needed: 3, sort: 3, per_guests: 4 },
  ],
  kids_party: [
    { name: 'Cake', qty_needed: 1, sort: 0 },
    { name: 'Juice', qty_needed: 12, sort: 1, per_guests: 1 },
    { name: 'Paper plates', qty_needed: 20, sort: 2, per_guests: 1 },
    { name: 'Party bags', qty_needed: 10, sort: 3, per_guests: 1 },
  ],
  leaving_do: [
    { name: 'Cake', qty_needed: 1, sort: 0 },
    { name: 'Card', qty_needed: 1, sort: 1 },
    { name: 'Drinks', qty_needed: 12, sort: 2, per_guests: 1 },
    { name: 'Snacks', qty_needed: 4, sort: 3, per_guests: 4 },
  ],
  hen_stag: [
    { name: 'Prosecco', qty_needed: 6, sort: 0, per_guests: 2 },
    { name: 'Nibbles', qty_needed: 4, sort: 1, per_guests: 3 },
    { name: 'Decorations', qty_needed: 1, sort: 2 },
    { name: 'Games', qty_needed: 1, sort: 3 },
  ],
  christmas_do: [
    { name: 'Mince pies', qty_needed: 24, sort: 0, per_guests: 1 },
    { name: 'Mulled wine', qty_needed: 4, sort: 1, per_guests: 4 },
    { name: 'Cheese board', qty_needed: 2, sort: 2, per_guests: 8 },
    { name: 'Crisps', qty_needed: 4, sort: 3, per_guests: 4 },
  ],
  bonfire_night: [
    { name: 'Logs', qty_needed: 2, sort: 0, per_guests: 8 },
    { name: 'Marshmallows', qty_needed: 4, sort: 1, per_guests: 4 },
    { name: 'Hot chocolate', qty_needed: 4, sort: 2, per_guests: 4 },
    { name: 'Soup', qty_needed: 3, sort: 3, per_guests: 5 },
  ],
}

export const TEMPLATE_LABELS: Record<TemplateKey, string> = {
  bbq: 'BBQ',
  birthday: 'Birthday',
  house_party: 'House party',
  dinner_party: 'Dinner party',
  bring_a_dish: 'Bring a dish',
  games_night: 'Games night',
  kids_party: "Kids' party",
  leaving_do: 'Leaving do',
  hen_stag: 'Hen or stag',
  christmas_do: 'Christmas do',
  bonfire_night: 'Bonfire night',
  custom: 'Custom (start empty)',
}

// Display order for the create-form chips: the everyday occasions first, the
// seasonal ones later, "start empty" last. The first entry is the default when
// nothing is remixed.
export const TEMPLATE_ORDER: TemplateKey[] = [
  'bbq',
  'birthday',
  'house_party',
  'dinner_party',
  'bring_a_dish',
  'games_night',
  'kids_party',
  'leaving_do',
  'hen_stag',
  'christmas_do',
  'bonfire_night',
  'custom',
]

// The starter list as names, amounts and order (the shape it has always had).
export function seedItemsFor(key: TemplateKey): TemplateItem[] {
  return ruledSeedItemsFor(key).map(({ name, qty_needed, sort }) => ({ name, qty_needed, sort }))
}

// The same list with each item's rule, for insertParty.
export function ruledSeedItemsFor(key: TemplateKey): RuledTemplateItem[] {
  if (key === 'custom') return []
  return TEMPLATES[key]
}
