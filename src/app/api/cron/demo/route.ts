import * as Sentry from '@sentry/nextjs'
import { revalidatePath } from 'next/cache'
import { cronGuard } from '@/lib/cron-auth'
import { DEMO_SLUG } from '@/lib/demo'
import { refreshDemoParty } from '@/lib/demo-refresh'
import { reportError, reportWarning } from '@/lib/monitoring'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * The live example's daily reset (see vercel.json for the schedule): moves the party
 * at NEXT_PUBLIC_DEMO_SLUG to the next Saturday about two weeks out and puts back its
 * starting set, clearing whatever visitors added (refreshDemoParty, demo-refresh.ts).
 *
 *   200 { status: 'reset', startsAt }   done
 *   200 { status: 'unconfigured' }      no demo slug set: nothing to do
 *   200 { status: 'missing' }           the slug's party is gone (taken down?) — it is
 *                                       NOT recreated; monitoring is warned instead
 *   500 { error }                       a step failed; the next run starts over
 *
 * Guarded by CRON_SECRET (cronGuard). Unmonitored by Sentry Crons (the free plan's
 * one monitor is the reminder's); a failure still reaches Sentry as an error, and a
 * missed day only means the date moves a day later.
 */
export async function GET(request: Request) {
  const refused = await cronGuard(request)
  if (refused) return refused
  if (!DEMO_SLUG) return Response.json({ status: 'unconfigured' })

  try {
    const result = await refreshDemoParty(DEMO_SLUG)
    if (result.status === 'missing') {
      reportWarning('demo', 'the live example party is missing; not recreating it', { throttle: 'demo:missing' })
      return Response.json(result)
    }
    if (result.status === 'failed') {
      reportError('demo', `reset failed at ${result.stage}`, { err: new Error(result.error), throttle: 'demo:failed' })
      return Response.json({ error: 'reset failed' }, { status: 500 })
    }
    // The landing page reads the example's title and date (5-minute ISR), and the
    // example page itself is dynamic; refresh both now rather than on their timers.
    revalidatePath('/')
    revalidatePath(`/p/${DEMO_SLUG}`)
    console.log(`[cron] demo: reset, now ${result.startsAt}`)
    return Response.json(result)
  } catch (err) {
    reportError('demo', 'reset threw', { err })
    return Response.json({ error: 'reset failed' }, { status: 500 })
  } finally {
    // As in the email cron: Vercel can freeze the function once the response is sent.
    await Sentry.flush(2000)
  }
}
