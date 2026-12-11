import * as Sentry from '@sentry/nextjs'
import { runEmailBatch, runHostAgainBatch, type EmailBatchResult } from '@/lib/cron-emails'
import { cronGuard } from '@/lib/cron-auth'
import { reportError } from '@/lib/monitoring'
import vercelConfig from '../../../../../vercel.json'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// One batch awaits its sends sequentially; a busy day needs more than Hobby's 10s.
export const maxDuration = 60

// Read from the reminder entry in vercel.json so the two can't drift. Only the
// reminder batch has a Sentry Cron monitor: the free plan includes exactly one, and a
// missed reminder can't be recovered after the party, while a missed recap can be
// re-run by hand. A failed recap batch still reaches Sentry as an error, and a missed
// reminder check-in is also a strong hint the recap cron (same deployment, route and
// env) isn't firing.
const REMINDER_SCHEDULE = (() => {
  const entry = vercelConfig.crons.find((c) => c.path === '/api/cron/emails?kind=reminder')
  if (!entry) throw new Error('vercel.json has no reminder cron entry')
  return entry.schedule
})()

/**
 * The daily email batches (see vercel.json for the schedule).
 *
 *   GET /api/cron/emails?kind=reminder     day-before reminders (17:00 UTC)
 *   GET /api/cron/emails?kind=recap        day-after recaps (12:00 UTC)
 *   GET /api/cron/emails?kind=host_again   the owner's opt-in host-again email (14:00 UTC)
 *
 * Each batch has its own cron and its own 60s invocation, so a busy recap day can't
 * eat into host-again's time. Each one stops at BATCH_TIME_BUDGET_MS and reports any
 * parties it didn't reach. Only the reminder has a Sentry Cron monitor (the free plan
 * includes one); recap and host-again failures still reach Sentry as errors, and a
 * missed one can be re-run by hand.
 *
 * Guarded by CRON_SECRET through cronGuard (cron-auth.ts): refused in production
 * when no secret is set, open for local runs (scripts/send-reminders.mjs).
 *
 * Safe to hit twice: every send is claimed in email_sends before it goes out, so a
 * retry, an overlapping run or a manual trigger skips what's already been sent.
 */
export async function GET(request: Request) {
  const kind = new URL(request.url).searchParams.get('kind') ?? 'reminder'
  if (kind !== 'reminder' && kind !== 'recap' && kind !== 'host_again') {
    return Response.json({ error: 'unknown kind' }, { status: 400 })
  }

  const refused = await cronGuard(request)
  if (refused) return refused

  const logged = async (run: () => Promise<EmailBatchResult>) => {
    const result = await run()
    console.log(
      `[cron] ${result.kind}: ${result.sent} sent, ${result.skipped} skipped, ${result.deferred} deferred, ${result.failed} failed, ${result.unreached} unreached, ${result.parties} part${result.parties === 1 ? 'y' : 'ies'}`,
    )
    return result
  }

  try {
    if (kind === 'reminder') {
      // withMonitor records in_progress, then ok — or error if the batch throws.
      const result = await Sentry.withMonitor('emails-reminder', () => logged(() => runEmailBatch('reminder')), {
        schedule: { type: 'crontab', value: REMINDER_SCHEDULE },
        // Vercel Hobby fires a daily cron anywhere within its hour.
        checkinMargin: 60,
        maxRuntime: 5,
        timezone: 'UTC',
      })
      return Response.json(result)
    }
    if (kind === 'host_again') return Response.json(await logged(() => runHostAgainBatch()))
    return Response.json(await logged(() => runEmailBatch('recap')))
  } catch (err) {
    reportError('cron', 'batch failed', { err, extra: { kind } })
    return Response.json({ error: 'batch failed' }, { status: 500 })
  } finally {
    // withMonitor and captureException only queue events; Vercel can freeze the
    // function as soon as the response is returned, which would turn an "ok"
    // check-in into a false "timed out" alert. A no-op without a DSN.
    await Sentry.flush(2000)
  }
}
