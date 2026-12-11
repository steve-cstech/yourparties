import type { AppHostLinkParty } from '@/lib/app-api-types'
import { appJson, appRoute, AppApiError, hostTokenHeader } from '@/lib/app-api'
import { getPartyByHostToken } from '@/lib/parties'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET /api/app/v1/parties/by-link — which party a host link opens, for a link the
// app was handed (pasted or scanned). The link is in X-Host-Token, never the URL.
export const GET = appRoute(async (req: Request) => {
  const token = hostTokenHeader(req)
  if (!token) throw new AppApiError(401, 'invalid_host_link', 'Send the host link.')
  const party = await getPartyByHostToken(token)
  if (!party) throw new AppApiError(403, 'forbidden', "You can't manage this party.")
  return appJson({ slug: party.guest_slug, title: party.title } satisfies AppHostLinkParty)
})
