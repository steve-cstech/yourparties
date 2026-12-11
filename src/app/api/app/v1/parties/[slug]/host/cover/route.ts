import { appHostGuard, appRoute, readMultipart, tooManyRequests } from '@/lib/app-api'
import { finishHostOp, hostCtx, type SlugCtx } from '@/lib/ops/host-route'
import { clientIp, rateLimit, secondsUntilWindowEnd } from '@/lib/rate-limit'
import * as ops from '@/lib/ops/host'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// multipart/form-data with the image in the `cover` field; prepareUpload re-encodes it.
// The web action's own per-IP budget (`cover:<ip>`, so both doors share one cap; the
// app API's coarse 300/min is far too loose for an image decode), checked before the
// body is read; the op adds the per-party one.
export const POST = appRoute(async (req: Request, ctx: SlugCtx) => {
  const { slug } = await ctx.params
  if (!(await rateLimit(`cover:${await clientIp()}`, ops.COVER_UPLOADS_PER_IP_PER_HOUR, 60 * 60 * 1000))) {
    throw tooManyRequests(secondsUntilWindowEnd(60 * 60 * 1000))
  }
  const g = await appHostGuard(req, slug)
  const form = await readMultipart(req)
  const res = await ops.setCover(hostCtx(req, g), form.get('cover'))
  return finishHostOp(g, res)
})
