import type { AppOwnedParty } from '../../src/lib/app-api-types'
import type { HeldHostLink } from './secure'

export interface PartyListRow {
  slug: string
  title: string | null
  startsAt: string | null
  source: 'owned' | 'link' | 'both'
}

// One row per party: the account's own (newest first, undated last), then the
// ones this phone only holds a host link for (stored order, titles filled lazily).
export function mergeParties(owned: AppOwnedParty[], held: HeldHostLink[]): PartyListRow[] {
  const heldSlugs = new Set(held.map((h) => h.slug))
  const time = (iso: string | null) => (iso ? Date.parse(iso) : null)
  const rows: PartyListRow[] = owned
    .map((p) => ({
      slug: p.guest_slug,
      title: p.title,
      startsAt: p.starts_at,
      source: heldSlugs.has(p.guest_slug) ? ('both' as const) : ('owned' as const),
    }))
    .sort((a, b) => {
      const x = time(a.startsAt)
      const y = time(b.startsAt)
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
      return y - x
    })
  const ownedSlugs = new Set(owned.map((p) => p.guest_slug))
  for (const h of held) {
    if (!ownedSlugs.has(h.slug)) rows.push({ slug: h.slug, title: null, startsAt: null, source: 'link' })
  }
  return rows
}
