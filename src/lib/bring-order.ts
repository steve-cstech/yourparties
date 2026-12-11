// The guest bring-list's row order. Client-safe and pure (no imports).
//
// Open items come first, then the fully claimed ones — but that order is worked
// out ONCE, when the guest opens the page, and then frozen for the visit. If it
// were re-sorted on every render, claiming the last slot of an item would send
// that row to the bottom the moment the guest tapped it, and the next row's live
// "I'll bring this" button would slide under their finger: a double-tap would
// claim something they never chose. The order catches up on the next visit.

type Ranked = { id: string; remaining: number }

// Each item's position: open items first, then full ones, each in source order.
export function rankOf(items: readonly Ranked[]): Record<string, number> {
  const open = items.filter((it) => it.remaining > 0)
  const full = items.filter((it) => it.remaining <= 0)
  const rank: Record<string, number> = {}
  ;[...open, ...full].forEach((it, i) => {
    rank[it.id] = i
  })
  return rank
}

// The items in their frozen order. Items the rank doesn't know (the host added
// them since) go at the very end in source order, so nothing already on screen
// moves; items no longer present simply drop out.
export function orderItems<T extends Ranked>(items: readonly T[], rank: Record<string, number>): T[] {
  const known = items.filter((it) => it.id in rank).sort((a, b) => rank[a.id] - rank[b.id])
  const added = items.filter((it) => !(it.id in rank))
  return [...known, ...added]
}
