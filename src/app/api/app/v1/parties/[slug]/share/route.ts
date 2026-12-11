import type { AppOk } from '@/lib/app-api-types'
import { appHostGuard, appJson, appRoute, readJson } from '@/lib/app-api'
import { logEvent } from '@/lib/events'
import type { SlugCtx } from '@/lib/ops/host-route'
import { SHARE_LIMIT_MAX, SHARE_LIMIT_WINDOW_MS } from '@/lib/share-limit'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { appShareInput } from '@/lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST /api/app/v1/parties/[slug]/share — the host shared the guest link. A funnel
// event, so it's written server-side; same bucket as the web's recordShare, and
// likewise silent when limited. `surface: 'pass_on'` is the "Pass it on" message.
export const POST = appRoute(async (req: Request, ctx: SlugCtx) => {
  const { slug } = await ctx.params
  const g = await appHostGuard(req, slug)
  const { channel, surface } = await readJson(req, appShareInput)
  if (await rateLimit(`share:${await clientIp()}`, SHARE_LIMIT_MAX, SHARE_LIMIT_WINDOW_MS)) {
    await logEvent({ name: 'link_shared', party_id: g.partyId, props: { channel, surface: surface ?? 'host', client: 'app' } })
  }
  return appJson({ ok: true } satisfies AppOk)
})
