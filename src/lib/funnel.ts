import 'server-only'
import { isDemoSlug } from './demo'
import { holdsHostCookie } from './parties'

// Every guest-surface funnel write must apply the same exclusions as the
// guest_viewed denominator (recordView). Otherwise numerators — claims, RSVPs,
// songs, conversions — include demo-party and host traffic that the denominator
// drops, and the north-star rate reads high. Only the event is skipped; the user
// action itself always proceeds.
//
// The rule reads no request state. holdsHostCapability is a valid host cookie on
// the web (countsAsGuestFunnel below) and a verified host link in the app's
// X-Host-Token header (appCountsAsGuestFunnel in app-api.ts). isOriginHostFor in
// parties.ts must treat the same hold as the origin's host.
export function guestFunnelCounts(slug: string, holdsHostCapability: boolean): boolean {
  if (isDemoSlug(slug)) return false
  return !holdsHostCapability
}

export async function countsAsGuestFunnel(slug: string, partyId: string): Promise<boolean> {
  return guestFunnelCounts(slug, await holdsHostCookie(partyId))
}
