// Client-safe (no imports): how long the guest page's error boundary
// (src/app/p/[slug]/error.tsx) waits before its next retry on its own. Quick at
// first, so a blip recovers in seconds, then once a minute, so a long outage
// doesn't have every open tab re-render the party every few seconds.
const STEPS_MS = [5000, 10_000, 30_000]
const THEN_MS = 60_000

export function retryDelayMs(attempt: number): number {
  return STEPS_MS[attempt] ?? THEN_MS
}

// The count can't live in the component: a failed retry makes React rebuild the
// boundary's fallback from scratch, which would put it back to 0 every time. So
// the boundary keeps a module-level log keyed by address (module state survives
// the remount). A mount only reads it (delayBeforeRetry); each retry writes it
// (noteRetry), so a remount never counts twice. After a quiet gap the count starts
// again, so tomorrow's hiccup isn't met with a minute's wait.
export const RETRY_IDLE_RESET_MS = 5 * 60_000

export type RetryLog = Map<string, { attempts: number; at: number }>

function attemptsSoFar(log: RetryLog, key: string, now: number): number {
  const last = log.get(key)
  return last && now - last.at <= RETRY_IDLE_RESET_MS ? last.attempts : 0
}

export function delayBeforeRetry(log: RetryLog, key: string, now: number): number {
  return retryDelayMs(attemptsSoFar(log, key, now))
}

export function noteRetry(log: RetryLog, key: string, now: number): void {
  log.set(key, { attempts: attemptsSoFar(log, key, now) + 1, at: now })
}
