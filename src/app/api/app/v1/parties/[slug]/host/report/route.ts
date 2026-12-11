import { after } from 'next/server'
import type { AppOk } from '@/lib/app-api-types'
import { AppApiError, appHostGuard, appJson, appRoute, readJson, tooManyRequests } from '@/lib/app-api'
import type { SlugCtx } from '@/lib/ops/host-route'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { reportError } from '@/lib/monitoring'
import { alertAdminsOfReport, createReport } from '@/lib/reports'
import { appReportInput } from '@/lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST /api/app/v1/parties/[slug]/host/report {reason, detail?, photo_id?} — the
// host reports something on their own party to YourParties (App Store 1.2). The same
// path as the web's submitReport: the `report:` per-IP budget, createReport (which
// re-verifies a photo id against this party), then the founders' alert after the
// response. Host-guarded, so this door adds nothing the public report page lacks.
export const POST = appRoute(async (req: Request, ctx: SlugCtx) => {
  const { slug } = await ctx.params
  await appHostGuard(req, slug)
  const body = await readJson(req, appReportInput)
  const ip = await clientIp()
  if (!(await rateLimit(`report:${ip}`, 10, 60 * 60 * 1000))) throw tooManyRequests()

  const res = await createReport({ slug, reason: body.reason, detail: body.detail, photoId: body.photo_id, reporterIp: ip })
  if (!res.ok) throw new AppApiError(400, 'rejected', res.error)
  after(() =>
    alertAdminsOfReport(
      { slug, reason: body.reason, detail: body.detail?.trim() || null, photo: Boolean(body.photo_id) },
      ip,
    ).catch((e) => reportError('reports', 'report alert failed', { extra: { error: String(e) }, throttle: 'reports:alert-fail' })),
  )
  return appJson({ ok: true } satisfies AppOk)
})
