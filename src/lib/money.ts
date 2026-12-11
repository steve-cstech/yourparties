// Money display + chip-in arithmetic.
//
// Money is stored and computed in integer pence everywhere (parties.cost_total_pence);
// pounds only ever exist as the host's typed input and the guest's rendered string.
// No float money: 0.1 + 0.2 problems in a number shown to guests are not worth the
// convenience of pounds.

/**
 * £12 for a round amount, £12.50 otherwise. en-GB grouping for large values
 * (£1,250). Deterministic and locale-pinned so SSR and hydration can't disagree.
 */
export function formatPence(pence: number): string {
  const pounds = pence / 100
  return Number.isInteger(pounds)
    ? `£${pounds.toLocaleString('en-GB')}`
    : `£${pounds.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/**
 * The per-person chip-in suggestion: the host's total split across the guests who
 * said they're going, rounded UP to the nearest 10p so the suggestion never
 * undershoots what the host actually spent.
 *
 * Null when there's nothing honest to suggest — no total set, a zero total, or
 * nobody going yet (dividing by zero guests would produce a nonsense number).
 */
export function suggestedPerPersonPence(costTotalPence: number | null, attendees: number): number | null {
  if (costTotalPence == null || costTotalPence <= 0 || attendees <= 0) return null
  return Math.ceil(costTotalPence / attendees / 10) * 10
}
