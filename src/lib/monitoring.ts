import 'server-only'
import * as Sentry from '@sentry/nextjs'

// The one way to report a failure from server code: the same `[area] message`
// console line as before, plus a Sentry event when a DSN is configured (without
// one, Sentry was never initialised and capture is a no-op). Monitoring must never
// break a user action (the logEvent rule), so neither function can throw.
//
// Per-request failure sites (Redis down, Resend erroring, an events insert failing)
// pass a `throttle` key so an outage can't burn the free-tier event quota: Sentry
// hears about that key at most once per THROTTLE_MS per instance. The console line
// is never throttled — the function logs still show every occurrence.

export const THROTTLE_MS = 60_000

export interface ReportOptions {
  /** The underlying error; without one, an Error is built from the message. */
  err?: unknown
  extra?: Record<string, unknown>
  /** Send to Sentry at most once per THROTTLE_MS for this key. */
  throttle?: string
}

const lastSent = new Map<string, number>()

function shouldSend(throttle: string | undefined): boolean {
  if (!throttle) return true
  const now = Date.now()
  const last = lastSent.get(throttle)
  if (last !== undefined && now - last < THROTTLE_MS) return false
  lastSent.set(throttle, now)
  return true
}

export function reportError(area: string, message: string, { err, extra, throttle }: ReportOptions = {}): void {
  try {
    // Constant format string: a '%' in a message can't forge or garble the line.
    console.error('[%s] %s', area, message, err ?? '', extra ?? '')
    if (!shouldSend(throttle)) return
    Sentry.captureException(err ?? new Error(message), {
      tags: { area },
      extra: { message, ...extra },
    })
  } catch {
    /* monitoring must never throw */
  }
}

export function reportWarning(
  area: string,
  message: string,
  { extra, throttle }: Omit<ReportOptions, 'err'> = {},
): void {
  try {
    console.error('[%s] %s', area, message, extra ?? '')
    if (!shouldSend(throttle)) return
    Sentry.captureMessage(`[${area}] ${message}`, { level: 'warning', tags: { area }, extra })
  } catch {
    /* monitoring must never throw */
  }
}

/**
 * Next's onRequestError hook (instrumentation.ts), throttled. Anyone can make a
 * route throw on purpose (a Server Action called with junk arguments, say), and
 * every uncaught error would otherwise be a Sentry event, so a script could spend
 * the month's quota and real errors would then be dropped. One event per route and
 * route type per THROTTLE_MS per instance: the key comes from the route table, never
 * from the request or the error, so it can't be varied to dodge the throttle or grow
 * the map. Next still logs every error to the function logs.
 */
export function captureRequestErrorThrottled(...args: Parameters<typeof Sentry.captureRequestError>): void {
  try {
    const ctx = args[2] as { routePath?: string; routeType?: string } | undefined
    if (!shouldSend(`request:${ctx?.routeType ?? '?'}:${ctx?.routePath ?? '?'}`)) return
    Sentry.captureRequestError(...args)
  } catch {
    /* monitoring must never throw */
  }
}

/** Test hook: forget every throttle window. */
export function resetReportThrottle(): void {
  lastSent.clear()
}
