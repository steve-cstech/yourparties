'use server'

import { headers } from 'next/headers'
import { resolvePartyIdBySlug, getPartyByHostToken, resolveHostCapability } from '@/lib/parties'
import { getSignedInHost } from '@/lib/host-session'
import { SHARE_LIMIT_MAX, SHARE_LIMIT_WINDOW_MS } from '@/lib/share-limit'
import { getGuestToken } from '@/lib/identity'
import { logEvent } from '@/lib/events'
import { countsAsGuestFunnel } from '@/lib/funnel'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { isDemoSlug } from '@/lib/demo'
import { SLUG_PATTERN } from '@/lib/tokens'

// Belt-and-suspenders: the client effect already excludes JS-less unfurl bots,
// this catches UA-identifiable crawlers that do run scripts. Assistants fetching a
// page for their user too: ChatGPT-User already matches "bot" (openai.com/bot).
const BOT_UA =
  /(bot|crawl|spider|slurp|claude-user|perplexity-user|facebookexternalhit|whatsapp|slackbot|telegrambot|twitterbot|discordbot|embedly|quora link preview|preview|prerender|headless|lighthouse|pingdom)/i

// These actions are public (any caller). They only WRITE funnel events, but that
// funnel is the metric the whole build exists to measure — so throttle per IP and
// length-cap the free-text props to keep the events table clean and bounded.
//
// A Server Action's arguments are whatever the caller serialised, not the declared
// types: a list or an object where a string is expected would sail through a bare
// .slice() and be stored as sent. So every argument is checked to really be a short
// string, and anything else drops the event.
const MAX_PROP = 40
const shortText = (v: unknown): string | null =>
  typeof v === 'string' && v.length <= MAX_PROP ? v : null
const isSlug = (v: unknown): v is string => typeof v === 'string' && SLUG_PATTERN.test(v)

// Fired from a real client effect on /p/[slug]. Excludes bots + the party's own host.
export async function recordView(slug: string): Promise<void> {
  if (!isSlug(slug)) return
  if (!(await rateLimit(`view:${await clientIp()}`, 120, 60 * 1000))) return

  // The landing-page "live example" party is demo traffic, not real funnel entry —
  // exclude it here, in the one place, alongside the bot + host-cookie exclusions.
  if (isDemoSlug(slug)) return

  const h = await headers()
  if (BOT_UA.test(h.get('user-agent') ?? '')) return

  const partyId = await resolvePartyIdBySlug(slug)
  if (!partyId) return

  // Exclude the host's own view from the north-star denominator.
  if (!(await countsAsGuestFunnel(slug, partyId))) return

  const token = await getGuestToken(slug)
  await logEvent({ name: 'guest_viewed', party_id: partyId, guest_token: token, props: {} })
}

// Resolve the party for a GUEST-surface funnel write, applying the same exclusions
// recordView uses so these secondary dimensions stay as clean as the guest_viewed
// denominator: the seeded demo/example party and the party's own host never count
// (the demo flips to recap mode once its date passes, so recap events need this too).
// Returns null to signal "skip logging".
async function guestFunnelParty(slug: string): Promise<string | null> {
  if (isDemoSlug(slug)) return null
  const partyId = await resolvePartyIdBySlug(slug)
  if (!partyId) return null
  return (await countsAsGuestFunnel(slug, partyId)) ? partyId : null
}

export async function recordCtaClick(slug: string, surface: string): Promise<void> {
  if (!isSlug(slug)) return
  const surfaceProp = shortText(surface)
  if (surfaceProp === null) return
  if (!(await rateLimit(`cta:${await clientIp()}`, 120, 60 * 1000))) return
  const partyId = await guestFunnelParty(slug)
  if (!partyId) return
  const token = await getGuestToken(slug)
  await logEvent({ name: 'cta_clicked', party_id: partyId, guest_token: token, props: { surface: surfaceProp } })
}

// Fired when a guest taps "Add to calendar" — the only retention hook we have
// without accounts (it puts the party + link back in front of them days later).
export async function recordCalendarAdded(slug: string): Promise<void> {
  if (!isSlug(slug)) return
  if (!(await rateLimit(`cal:${await clientIp()}`, 120, 60 * 1000))) return
  const partyId = await guestFunnelParty(slug)
  if (!partyId) return
  const token = await getGuestToken(slug)
  await logEvent({ name: 'calendar_added', party_id: partyId, guest_token: token, props: {} })
}

// The post-party recap is the second viral moment — a re-broadcast into the same
// warm chat. These two events measure it. recap_viewed fires on recap render;
// recap_shared when someone forwards the recap.
export async function recordRecapView(slug: string): Promise<void> {
  if (!isSlug(slug)) return
  if (!(await rateLimit(`recapv:${await clientIp()}`, 120, 60 * 1000))) return
  const partyId = await guestFunnelParty(slug)
  if (!partyId) return
  const token = await getGuestToken(slug)
  await logEvent({ name: 'recap_viewed', party_id: partyId, guest_token: token, props: {} })
}

export async function recordRecapShare(slug: string, channel: string): Promise<void> {
  if (!isSlug(slug)) return
  const channelProp = shortText(channel)
  if (channelProp === null) return
  if (!(await rateLimit(`recaps:${await clientIp()}`, 120, 60 * 1000))) return
  const partyId = await guestFunnelParty(slug)
  if (!partyId) return
  const token = await getGuestToken(slug)
  await logEvent({
    name: 'recap_shared',
    party_id: partyId,
    guest_token: token,
    props: { channel: channelProp },
  })
}

// Host-surface share (from /created + the admin page). Stamped surface:'host' so host
// vs. guest sharing stays separable in the funnel. The party comes from the host
// link when the caller holds one; the signed-in owner's dashboard (/p/[slug]/host)
// has no link, so there it comes from the slug plus the session, through
// resolveHostCapability — the same rule as every host action, so only the owner's own
// parties count. `slug` is a trailing optional argument because tabs already open
// still call recordShare(hostToken, channel). `surface` is 'pass_on' for the "Pass it
// on" message ("Your turn next"); anything else is the ordinary 'host' share.
export async function recordShare(hostToken: string, channel: string, slug?: string, surface?: string): Promise<void> {
  if (typeof hostToken !== 'string' || hostToken.length > 100) return
  if (slug !== undefined && !isSlug(slug)) return
  const channelProp = shortText(channel)
  if (channelProp === null) return
  if (!hostToken && !slug) return
  if (!(await rateLimit(`share:${await clientIp()}`, SHARE_LIMIT_MAX, SHARE_LIMIT_WINDOW_MS))) return
  let partyId: string | null = null
  if (hostToken) {
    partyId = (await getPartyByHostToken(hostToken))?.id ?? null
  } else if (slug) {
    const g = await resolveHostCapability({ slug, hostToken: '', sessionHost: await getSignedInHost() })
    partyId = g.ok ? g.partyId : null
  }
  if (!partyId) return
  await logEvent({
    name: 'link_shared',
    party_id: partyId,
    props: { channel: channelProp, surface: shareSurface(surface) },
  })
}

// The host share's surface, from an allowlist: a caller's string is never stored.
const shareSurface = (v: unknown): 'host' | 'pass_on' => (v === 'pass_on' ? 'pass_on' : 'host')

// Guest-surface share (the "Invite more people" secondary loop on the guest page).
// A guest MUST NEVER hold the host token, so the party is re-derived from the public
// slug via the same choke point as every other guest action — never from a
// client-supplied party_id. Its own rate-limit bucket (`gshare:`) so it doesn't
// contend with host shares (`share:`) from the same IP. Stamped surface:'guest'.
export async function recordGuestShare(slug: string, channel: string): Promise<void> {
  if (!isSlug(slug)) return
  const channelProp = shortText(channel)
  if (channelProp === null) return
  if (!(await rateLimit(`gshare:${await clientIp()}`, 120, 60 * 1000))) return
  const partyId = await guestFunnelParty(slug)
  if (!partyId) return
  await logEvent({
    name: 'link_shared',
    party_id: partyId,
    props: { channel: channelProp, surface: 'guest' },
  })
}
