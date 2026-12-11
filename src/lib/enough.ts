// "Have we got enough?": the amounts a bring list should have for the number of
// people coming, from each item's "one for every N guests" rule.
//
// Pure and client-safe, shared by the server (which recomputes before applying,
// never trusting client numbers), the host dashboard and the Expo app (through
// Metro, see test/unit/app-shared-modules.test.ts). Nothing here changes an
// amount: the host sees the proposal and taps to accept it.

/** The bounds of items.per_guests (the CHECK in 0039_enough.sql). */
export const PER_GUESTS_MIN = 1
export const PER_GUESTS_MAX = 1000

export function isPerGuestsRule(value: number | null | undefined): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= PER_GUESTS_MIN &&
    value <= PER_GUESTS_MAX
  )
}

/** One for every `perGuests` guests, rounded up, and never below one. */
export function suggestedQty(perGuests: number, headcount: number): number {
  if (!(perGuests > 0) || !(headcount > 0)) return 1
  return Math.max(1, Math.ceil(headcount / perGuests))
}

export interface EnoughItem {
  id: string
  name: string
  qty_needed: number
  /** The rule; null or absent = no rule, so the item is left alone. */
  perGuests?: number | null
  /** SUM(claims.qty) on the item: a proposal never goes below it. */
  claimed: number
}

export interface EnoughChange {
  itemId: string
  name: string
  from: number
  to: number
}

/**
 * For each item with a rule whose amount no longer matches `headcount`, the
 * change to propose — floored at what guests have already claimed (the same floor
 * set_item_qty applies). Items with no rule, or whose amount already matches,
 * are left out. With nobody coming yet there is nothing to size to, so nothing
 * is proposed.
 */
export function enoughFor(items: readonly EnoughItem[], headcount: number): EnoughChange[] {
  if (!(headcount > 0)) return []
  const changes: EnoughChange[] = []
  for (const it of items) {
    if (!isPerGuestsRule(it.perGuests)) continue
    const to = Math.max(suggestedQty(it.perGuests, headcount), it.claimed)
    if (to !== it.qty_needed) changes.push({ itemId: it.id, name: it.name, from: it.qty_needed, to })
  }
  return changes
}
