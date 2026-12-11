import type { HostView } from '@/lib/app-api-types'
import { AppApiError, appHostGuard, appJson, appRoute, bearerHost } from '@/lib/app-api'
import { loadHostView } from '@/lib/host-view'
import type { SlugCtx } from '@/lib/ops/host-route'
import { getPartyById } from '@/lib/parties'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET /parties/[slug]/host: the dashboard's view-model (HostView). The app sends the
// host link, the bearer, or both; the bearer also makes account.kind 'owned'.
export const GET = appRoute(async (req: Request, ctx: SlugCtx) => {
  const { slug } = await ctx.params
  const g = await appHostGuard(req, slug)
  const sessionHost = await bearerHost(req)
  const party = await getPartyById(g.partyId)
  if (!party) throw new AppApiError(404, 'not_found', 'Party not found.')
  const view = await loadHostView(party, sessionHost)
  if (!view) throw new AppApiError(404, 'not_found', 'Party not found.')
  return appJson(view satisfies HostView)
})
