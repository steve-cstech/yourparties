// Which Speed Insights events may leave the browser: only ones whose address is the
// landing page or /create. The script stays loaded after a client-side move to another
// page, and the pages a new host lands on next (/created/<hostToken>,
// /p/<slug>/host/<hostToken>) carry the host link in their PATH, so cutting the query
// string isn't enough: an event for any other path is dropped whole. Pure (no imports),
// so it is unit-tested (speed-event.test.ts).
//
// What this does NOT promise: that every timing sent was measured on those two pages.
// In a browser without the soft-navigation API the collector files everything under the
// page that was first loaded, so interactions on a later page can be counted under
// /create. No address but these two is ever sent.
const SPEED_PATHS = ['/', '/create']

// Only gives a path-only address something to resolve against; it is never sent.
const BASE = 'https://www.yourparties.com'

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i

/**
 * The event to send, or null to send nothing. The address that goes out is rebuilt from
 * the parsed one (origin + path for a full address, the path alone for a bare path), so
 * what is sent is exactly what was checked: no query string or fragment (/create's can
 * carry a party's guest link and where the visitor came from), no dot segments, no
 * userinfo.
 */
export function speedEventFor<T extends { url: string }>(event: T): T | null {
  const raw = event.url
  if (!raw) return null
  const full = HAS_SCHEME.test(raw)
  // A bare path must be one: "//host/path" would resolve to another site's address.
  if (!full && !/^\/(?!\/)/.test(raw)) return null
  let parsed: URL
  try {
    parsed = new URL(raw, BASE)
  } catch {
    return null
  }
  if (!SPEED_PATHS.includes(parsed.pathname)) return null
  return { ...event, url: full ? `${parsed.origin}${parsed.pathname}` : parsed.pathname }
}
