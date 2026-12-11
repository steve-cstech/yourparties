// The "You're bringing …" phrase: a guest's own claims as one readable line,
// shared by the RSVP summary row and the bring-list intro strip so the two
// can't drift. Deliberately client-safe/pure (no zod, no server imports) —
// the browser and the tests import it directly.

import { TEMPLATE_LABELS } from './templates'
import type { ItemView, TemplateKey } from './types'

export interface BroughtItem {
  item: string
  qty: number
}

/** The caller's own claims across the list, in list order. */
export function myClaimedItems(items: ItemView[]): BroughtItem[] {
  return items.flatMap((it) =>
    it.claims.filter((c) => c.mine).map((c) => ({ item: it.name, qty: c.qty })),
  )
}

/**
 * "12 burgers and pudding" — qty + lower-cased item name, joined with ", "
 * and " and " before the last. A qty of 1 renders the bare item name
 * ("burgers"), not "1 burgers"; there are no articles ("a burger" vs
 * "an ice bag"), since item names are free text. Empty input renders ''.
 */
export function bringingPhrase(claims: BroughtItem[]): string {
  if (claims.length === 0) return ''
  const parts = claims.map((c) =>
    c.qty > 1 ? `${c.qty} ${c.item.toLowerCase()}` : c.item.toLowerCase(),
  )
  if (parts.length === 1) return parts[0]
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/**
 * What sits above (and below) the guest's bring list. Once the guest can act,
 * it is ONE strip whose words change but whose shape doesn't: before the first
 * claim it says "Pick something to bring.", after it "You're bringing: …".
 * Swapping between differently sized intros used to move the whole list down
 * under the finger at the moment of the first claim. The template credit is a
 * footnote below the list, so it can disappear without moving any row.
 */
export type BringListIntro =
  | { kind: 'empty' }
  | { kind: 'need-name' }
  | { kind: 'strip'; lead: string; open: string; footnote: string | null }

export function bringListIntro(
  items: ItemView[],
  { hasName, templateKey, hostName }: { hasName: boolean; templateKey: TemplateKey | null; hostName: string | null },
): BringListIntro {
  if (items.length === 0) return { kind: 'empty' }
  const mine = myClaimedItems(items)
  if (mine.length === 0 && !hasName) return { kind: 'need-name' }
  const openCount = items.filter((it) => it.remaining > 0).length
  const nothingClaimedYet = items.every((it) => it.claims.length === 0)
  // 'custom' has no seeded items to credit.
  const footnote =
    templateKey && templateKey !== 'custom' && nothingClaimedYet
      ? `${hostName ? `${hostName} started the list` : 'The list was started'} from the ${TEMPLATE_LABELS[templateKey]} template. Nothing’s been claimed yet, so you get first pick.`
      : null
  return {
    kind: 'strip',
    lead: mine.length > 0 ? `You’re bringing: ${bringingPhrase(mine)}.` : 'Pick something to bring.',
    // "Still open" read as unchanged after a guest took 1 of 12 drinks (the item
    // is still open); "need more" is true of a part-claimed item.
    open:
      openCount === 0
        ? 'All sorted ✓'
        : `${openCount} ${openCount === 1 ? 'item still needs' : 'items still need'} more`,
    footnote,
  }
}
