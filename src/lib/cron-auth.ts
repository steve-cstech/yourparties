import 'server-only'
import * as Sentry from '@sentry/nextjs'
import { constantTimeEqual } from '@/lib/parties'
import { reportError } from '@/lib/monitoring'

/**
 * The one guard in front of every cron route (vercel.json). Vercel Cron sends
 * `Authorization: Bearer $CRON_SECRET`; anything else is a 401. With no secret
 * configured the routes refuse in production (a misconfigured deploy must not expose
 * a public endpoint that emails every guest or rewrites the live example) and allow
 * local runs, which is how scripts/send-reminders.mjs drives them in development.
 *
 * Returns the refusal to send back, or null to go on.
 */
export async function cronGuard(request: Request): Promise<Response | null> {
  const secret = process.env.CRON_SECRET
  if (secret) {
    if (!constantTimeEqual(request.headers.get('authorization') ?? '', `Bearer ${secret}`)) {
      return Response.json({ error: 'unauthorised' }, { status: 401 })
    }
    return null
  }
  if (process.env.NODE_ENV === 'production') {
    // Throttled: anyone can hit this unauthenticated, so it must not be a quota pump.
    reportError('cron', 'CRON_SECRET is not set; refusing to run cron jobs', { throttle: 'cron:no-secret' })
    await Sentry.flush(2000)
    return Response.json({ error: 'CRON_SECRET is not set' }, { status: 503 })
  }
  return null
}
