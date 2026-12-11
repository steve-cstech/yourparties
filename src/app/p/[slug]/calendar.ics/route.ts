import { getPartyPublic } from '@/lib/parties'
import { buildIcs } from '@/lib/ics'

// GET /p/[slug]/calendar.ics — download the party as a calendar event. Only
// guest-safe (public capability) fields; no host token in the payload. Node
// runtime (default) so supabaseServer()'s server-only client loads.
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const party = await getPartyPublic(slug)
  if (!party) return new Response('Not found', { status: 404 })

  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
  const url = `${site}/p/${slug}`
  const ics = buildIcs({
    uid: `party-${party.id}@yourparties`,
    title: party.title,
    startsAt: party.starts_at,
    location: party.location_text,
    url,
    description: `You're invited! RSVP, claim what to bring, and add songs: ${url}`,
  })
  // A dateless party can't produce an event — nothing to download.
  if (!ics) return new Response('This party has no date yet.', { status: 404 })

  return new Response(ics, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'attachment; filename="party.ics"',
      'Cache-Control': 'no-store',
    },
  })
}
