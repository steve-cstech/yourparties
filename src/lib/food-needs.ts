import { DIETARY_ITEM_NAMES, DIETARY_KEYS, DIETARY_LABELS, foodItemQty, type DietaryKey } from './dietary'
import type { RsvpStatus } from './types'

// The host's "Food needs" summary (Have we got enough?): what guests ticked when
// replying, who ticked it, and whether the bring list already has an item for it.
// Host-only data — it is built from the host dashboard's rows (HostRsvpView carries
// `dietary` only on the host branch of loadGuestData) and never from a guest view.
// Pure and client-safe: the web dashboard works it out from the rows it shows (so a
// reply waiting on its Undo is left out), and loadHostView for the app.

export interface FoodNeedView {
  key: DietaryKey
  /** "Vegetarian" */
  label: string
  /** How many replies ticked it (a reply, not its plus-ones: the guest ticked for themselves). */
  count: number
  /** Who ticked it, in reply order. */
  names: string[]
  /** The item "Add to list" would add: "Vegetarian option". */
  itemName: string
  /** How many it would ask for: the count, or 1 for a health or belief need (foodItemQty). */
  itemQty: number
  /** The list already has an item added for this need (items.covers). */
  covered: boolean
  /** "Vegetarian ×3" */
  summary: string
}

export interface FoodNeedsView {
  needs: FoodNeedView[]
  /** "Vegetarian ×3, Gluten-free ×1" */
  summary: string
}

/**
 * The needs ticked on replies that are still coming (going or maybe: a "can't go"
 * is cleared on save, and is skipped here too), in DIETARY_KEYS order. Null when
 * nobody has ticked anything.
 */
export function foodNeedsView(
  rsvps: readonly { guest_name: string; status: RsvpStatus; dietary?: readonly string[] | null }[],
  items: readonly { covers?: string | null }[],
): FoodNeedsView | null {
  const needs: FoodNeedView[] = []
  for (const key of DIETARY_KEYS) {
    const names = rsvps.filter((r) => r.status !== 'no' && r.dietary?.includes(key)).map((r) => r.guest_name)
    if (names.length === 0) continue
    const label = DIETARY_LABELS[key]
    needs.push({
      key,
      label,
      count: names.length,
      names,
      itemName: DIETARY_ITEM_NAMES[key],
      itemQty: foodItemQty(key, names.length),
      covered: items.some((it) => it.covers === key),
      summary: `${label} ×${names.length}`,
    })
  }
  if (needs.length === 0) return null
  return { needs, summary: needs.map((n) => n.summary).join(', ') }
}

/** How many replies still coming ticked `key`, for the one-tap "Add to list". */
export function foodNeedCount(
  rsvps: readonly { status: RsvpStatus; dietary?: readonly string[] | null }[],
  key: DietaryKey,
): number {
  return rsvps.filter((r) => r.status !== 'no' && r.dietary?.includes(key)).length
}
