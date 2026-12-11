import { describe, it, expect } from 'vitest'
import { windowFor, WINDOWS, HOST_AGAIN_DAYS } from '@/lib/cron-emails'
import { isPartyOver, RECAP_GRACE_HOURS } from '@/lib/datetime'

// The windows decide who gets emailed, so they're pinned here rather than inferred.
// A reminder run at 17:00 covers parties starting 15–40h out, and a recap run at
// 12:00 covers 12–37h ago, but never a party still in its recap grace. Each window is
// the daily cadence plus an hour of slack, because Vercel Hobby fires a daily cron
// anywhere in its hour: consecutive runs up to 25h apart must still overlap.
describe('windowFor', () => {
  const H = 3600e3

  it('covers parties starting 15–40h ahead for reminders', () => {
    const { lo, hi } = windowFor('reminder', new Date('2026-10-10T17:00:00.000Z'))
    expect(lo.toISOString()).toBe('2026-10-11T08:00:00.000Z')
    expect(hi.toISOString()).toBe('2026-10-12T09:00:00.000Z')
  })

  it('covers parties that started 12–37h ago for recaps', () => {
    const { lo, hi } = windowFor('recap', new Date('2026-10-10T12:00:00.000Z'))
    expect(lo.toISOString()).toBe('2026-10-08T23:00:00.000Z')
    expect(hi.toISOString()).toBe('2026-10-10T00:00:00.000Z')
  })

  it('covers parties that started 335 days (plus a day and the slack) ago for host-again', () => {
    expect(HOST_AGAIN_DAYS).toBe(335)
    const { lo, hi } = windowFor('host_again', new Date('2026-10-10T12:00:00.000Z'))
    expect(hi.toISOString()).toBe('2025-11-09T12:00:00.000Z') // exactly 335 days before
    expect(lo.toISOString()).toBe('2025-11-08T11:00:00.000Z') // 25h further back
  })

  it('leaves no gap between daily runs, even when the next one fires up to an hour late', () => {
    const now = new Date('2026-10-10T12:00:00.000Z')
    for (const kind of ['reminder', 'recap', 'host_again'] as const) {
      for (const delay of [24 * H, 24.5 * H, 25 * H]) {
        const next = new Date(now.getTime() + delay)
        // The later run's window starts at or before the earlier run's window ends.
        expect(windowFor(kind, next).lo.getTime()).toBeLessThanOrEqual(windowFor(kind, now).hi.getTime())
      }
    }
  })

  it('never recaps a party before its page has flipped to recap mode', () => {
    expect(-WINDOWS.recap.toHours).toBeGreaterThanOrEqual(RECAP_GRACE_HOURS)

    const now = new Date('2026-10-10T12:00:00.000Z')
    const { lo, hi } = windowFor('recap', now)
    // The query is half-open (starts_at < hi), so every start it can return is over.
    expect(isPartyOver(lo.toISOString(), now)).toBe(true)
    expect(isPartyOver(new Date(hi.getTime() - 1).toISOString(), now)).toBe(true)
    // hi itself is excluded, and is exactly the grace boundary.
    expect(isPartyOver(hi.toISOString(), now)).toBe(false)
  })

  it('leaves a party that is in full swing alone', () => {
    // A party happening right now falls in neither window: recaps only look back
    // (past the recap grace) and reminders only look forward (15h out).
    const now = new Date('2026-10-10T17:00:00.000Z')
    expect(windowFor('recap', now).hi.getTime()).toBeLessThan(now.getTime())
    expect(windowFor('reminder', now).lo.getTime()).toBeGreaterThan(now.getTime())
  })
})
