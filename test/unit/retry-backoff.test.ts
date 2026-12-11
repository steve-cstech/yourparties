import { describe, expect, it } from 'vitest'
import { delayBeforeRetry, noteRetry, RETRY_IDLE_RESET_MS, retryDelayMs, type RetryLog } from '../../src/lib/retry-backoff'

// The guest page's error boundary retries by itself, backing off so a long outage
// doesn't have every open tab re-render the party every few seconds.
describe('retryDelayMs', () => {
  it('backs off 5s, 10s, 30s, then every 60s', () => {
    expect([0, 1, 2, 3, 4, 50].map(retryDelayMs)).toEqual([5000, 10_000, 30_000, 60_000, 60_000, 60_000])
  })
})

// A failed retry makes React rebuild the boundary's fallback from scratch, so the
// count lives outside the component, keyed by address. Each "remount" below only
// reads the log, as the component does on mount; each retry writes it.
describe('retry log', () => {
  it('advances across remounts: 5s, 10s, 30s, then 60s', () => {
    const log: RetryLog = new Map()
    let now = 1_000_000
    const delays: number[] = []
    for (let i = 0; i < 5; i++) {
      const d = delayBeforeRetry(log, '/p/abc', now) // a fresh mount reads the log
      delays.push(d)
      now += d
      noteRetry(log, '/p/abc', now) // the retry fails; the boundary mounts again
    }
    expect(delays).toEqual([5000, 10_000, 30_000, 60_000, 60_000])
  })

  it('a mount that only reads does not advance it', () => {
    const log: RetryLog = new Map()
    noteRetry(log, '/p/abc', 0)
    expect(delayBeforeRetry(log, '/p/abc', 1)).toBe(10_000)
    expect(delayBeforeRetry(log, '/p/abc', 2)).toBe(10_000)
  })

  it('starts again after a quiet gap', () => {
    const log: RetryLog = new Map()
    for (let i = 0; i < 4; i++) noteRetry(log, '/p/abc', i)
    expect(delayBeforeRetry(log, '/p/abc', 3 + RETRY_IDLE_RESET_MS)).toBe(60_000)
    expect(delayBeforeRetry(log, '/p/abc', 4 + RETRY_IDLE_RESET_MS)).toBe(5000)
    noteRetry(log, '/p/abc', 4 + RETRY_IDLE_RESET_MS)
    expect(delayBeforeRetry(log, '/p/abc', 5 + RETRY_IDLE_RESET_MS)).toBe(10_000)
  })

  it('keeps each address apart', () => {
    const log: RetryLog = new Map()
    noteRetry(log, '/p/abc', 0)
    noteRetry(log, '/p/abc', 1)
    expect(delayBeforeRetry(log, '/p/xyz', 2)).toBe(5000)
  })
})
