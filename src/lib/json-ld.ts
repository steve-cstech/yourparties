import type { PartyPublic } from './types'

// The Event JSON-LD on the guest page, for assistants reading a page their user
// opened ("what time is it, what should I bring?") — NOT for Google rich results.
// It is only safe because party pages are noindex (robots meta in generateMetadata
// plus the X-Robots-Tag header on /p/* in next.config.mjs, both promised on /trust):
// without that, structured data would invite search engines to list private parties
// and their addresses. Built from guest-safe columns only.
export function partyJsonLd(
  party: Pick<PartyPublic, 'title' | 'starts_at' | 'location_text' | 'host_name'>,
  guestUrl: string,
): string {
  const place = party.location_text?.trim()
  const host = party.host_name?.trim()
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: party.title,
    url: guestUrl,
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    ...(party.starts_at ? { startDate: new Date(party.starts_at).toISOString() } : {}),
    ...(place ? { location: { '@type': 'Place', name: place } } : {}),
    ...(host ? { organizer: { '@type': 'Person', name: host } } : {}),
  }
  // The title and place are host-typed: escape '<' so "</script>" can't close the tag.
  return JSON.stringify(data).replace(/</g, '\\u003c')
}
