// Single source of truth for the seeded "live example" party linked from the
// landing page. Kept in ONE place so the funnel exclusion can't rot: recordView
// short-circuits on it so example-page traffic never pollutes the guest_viewed
// denominator (the north-star metric). Set NEXT_PUBLIC_DEMO_SLUG to the seeded
// party's slug (public — it's a shareable guest slug, not a secret).
export const DEMO_SLUG = process.env.NEXT_PUBLIC_DEMO_SLUG || null

export function isDemoSlug(slug: string): boolean {
  return DEMO_SLUG !== null && slug === DEMO_SLUG
}
