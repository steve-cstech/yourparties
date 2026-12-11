import { sumGoing } from './attendance'
import { enoughFor } from './enough'
import type { RsvpStatus } from './types'

// "Have we got enough?" for one party: the proposal the host is shown and the one
// applyEnough applies, from the same inputs, so the card and the write can't drift.
// Pure and client-safe: the host dashboard works it out from the rows it shows (so
// rows waiting on an Undo are left out, as on the going tile), the host view for
// the app, and applyEnough from the rows it re-reads.

/**
 * The headcount the bring list is sized for: the same number the host sees on the
 * dashboard's "going" tile (going replies plus their plus-ones, sumGoing).
 */
export function enoughHeadcount(rsvps: readonly { status: RsvpStatus; party_size: number }[]): number {
  return sumGoing([...rsvps])
}

export interface EnoughSourceItem {
  id: string
  name: string
  qty_needed: number
  perGuests?: number | null
  claims: readonly { qty: number }[]
}

export interface EnoughChangeView {
  itemId: string
  name: string
  from: number
  to: number
  /** "Burgers 10 → 24" */
  label: string
}

export interface EnoughView {
  /** Going replies plus their plus-ones: the dashboard's "going" tile. */
  headcount: number
  /** What the list is sized for: the larger of `headcount` and the rough headcount. */
  sizedFor: number
  /** "24 coming", or "5 coming, about 30 expected" while the estimate is larger */
  headcountLabel: string
  changes: EnoughChangeView[]
  /** "24 coming. Burgers 10 → 24, Ice 2 → 3" */
  summary: string
}

/**
 * The proposed changes, or null when there is nothing to propose.
 *
 * A template list is sized to the host's rough headcount when the party is made,
 * and the first replies are few, so the list is sized to the LARGER of who's coming
 * and that estimate: early replies never propose cutting it down to one. With no
 * estimate (null or 0), the list's own amounts are the host's guess, so only
 * increases are proposed. Nothing is proposed while nobody is coming.
 */
export function enoughView(
  items: readonly EnoughSourceItem[],
  rsvps: readonly { status: RsvpStatus; party_size: number }[],
  headcountEst?: number | null,
): EnoughView | null {
  const headcount = enoughHeadcount(rsvps)
  if (!(headcount > 0)) return null
  const est = headcountEst != null && headcountEst > 0 ? headcountEst : null
  const sizedFor = Math.max(headcount, est ?? 0)
  const changes = enoughFor(
    items.map((it) => ({
      id: it.id,
      name: it.name,
      qty_needed: it.qty_needed,
      perGuests: it.perGuests,
      claimed: it.claims.reduce((s, c) => s + c.qty, 0),
    })),
    sizedFor,
  )
    .filter((c) => est !== null || c.to > c.from)
    .map((c) => ({ ...c, label: `${c.name} ${c.from} → ${c.to}` }))
  if (changes.length === 0) return null
  const headcountLabel = sizedFor > headcount ? `${headcount} coming, about ${sizedFor} expected` : `${headcount} coming`
  return {
    headcount,
    sizedFor,
    headcountLabel,
    changes,
    summary: `${headcountLabel}. ${changes.map((c) => c.label).join(', ')}`,
  }
}
