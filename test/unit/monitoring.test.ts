import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { format } from 'node:util'
import { readFileSync } from 'node:fs'

// The real SDK, uninitialised (as in local dev and CI: no DSN), with its capture
// functions wrapped so the throttle can be counted. The wrappers call through, so
// "never throws with Sentry uninitialised" is exercised against the real SDK.
vi.mock('@sentry/nextjs', async (importOriginal) => {
  const real = await importOriginal<typeof import('@sentry/nextjs')>()
  return {
    ...real,
    captureException: vi.fn(real.captureException),
    captureMessage: vi.fn(real.captureMessage),
    captureRequestError: vi.fn(),
  }
})

import * as Sentry from '@sentry/nextjs'
import { captureRequestErrorThrottled, reportError, reportWarning, resetReportThrottle, THROTTLE_MS } from '@/lib/monitoring'

describe('monitoring', () => {
  let consoleError: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    resetReportThrottle()
    vi.mocked(Sentry.captureException).mockClear()
    vi.mocked(Sentry.captureMessage).mockClear()
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    consoleError.mockRestore()
    vi.useRealTimers()
  })

  it('never throws with Sentry uninitialised, whatever it is given', () => {
    expect(() => reportError('events', 'insert failed', { err: new Error('boom') })).not.toThrow()
    expect(() => reportError('events', 'insert failed', { err: 'not an error' })).not.toThrow()
    expect(() => reportError('events', 'insert failed')).not.toThrow()
    expect(() => reportError('events', 'insert failed', { err: { weird: Symbol('x') }, extra: { a: 1 } })).not.toThrow()
    expect(() => reportWarning('cron', 'deferred', { extra: { kind: 'reminder' } })).not.toThrow()
    expect(() => reportWarning('cron', 'deferred')).not.toThrow()
  })

  it('never throws even when the SDK itself does', () => {
    vi.mocked(Sentry.captureException).mockImplementationOnce(() => {
      throw new Error('sdk exploded')
    })
    expect(() => reportError('email', 'send threw', { err: new Error('x') })).not.toThrow()
  })

  it('keeps the [area] prefix on the console line', () => {
    const line = (i: number) => format(...(consoleError.mock.calls[i] as [unknown, ...unknown[]]))
    reportError('rate-limit', 'Redis unavailable')
    expect(line(0).trim()).toBe('[rate-limit] Redis unavailable')
    reportWarning('cron', 'reminder: 3 email(s) deferred')
    expect(line(1).trim()).toBe('[cron] reminder: 3 email(s) deferred')
    // A format specifier inside the message is printed, not interpreted.
    reportError('events', 'insert failed: 100%s', { extra: { a: 1 } })
    expect(line(2)).toContain('[events] insert failed: 100%s')
  })

  it('captures an Error built from the message when no error is passed', () => {
    reportError('cron', 'CRON_SECRET is not set')
    const [captured, hint] = vi.mocked(Sentry.captureException).mock.calls[0]
    expect(captured).toBeInstanceOf(Error)
    expect((captured as Error).message).toBe('CRON_SECRET is not set')
    expect(hint).toMatchObject({ tags: { area: 'cron' } })
  })

  it('sends to Sentry at most once per throttle window, but always logs', () => {
    vi.useFakeTimers()
    const opts = { err: new Error('down'), throttle: 'rate-limit:redis' }

    for (let i = 0; i < 5; i++) reportError('rate-limit', 'Redis unavailable', opts)
    expect(Sentry.captureException).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledTimes(5)

    vi.advanceTimersByTime(THROTTLE_MS - 1)
    reportError('rate-limit', 'Redis unavailable', opts)
    expect(Sentry.captureException).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1)
    reportError('rate-limit', 'Redis unavailable', opts)
    expect(Sentry.captureException).toHaveBeenCalledTimes(2)
  })

  it('throttles each key independently', () => {
    reportError('events', 'insert failed', { throttle: 'events:a' })
    reportError('events', 'insert failed', { throttle: 'events:b' })
    reportError('events', 'insert failed', { throttle: 'events:a' })
    expect(Sentry.captureException).toHaveBeenCalledTimes(2)
  })

  it('sends warnings as warning-level messages', () => {
    reportWarning('cron', 'recap: 2 email(s) deferred', { extra: { kind: 'recap', deferred: 2 } })
    expect(Sentry.captureMessage).toHaveBeenCalledWith('[cron] recap: 2 email(s) deferred', {
      level: 'warning',
      tags: { area: 'cron' },
      extra: { kind: 'recap', deferred: 2 },
    })
  })

  describe('onRequestError', () => {
    const req = { path: '/p/x', method: 'POST', headers: {} }
    const ctx = (routePath: string) => ({ routerKind: 'App Router' as const, routePath, routeType: 'action' as const })

    beforeEach(() => vi.mocked(Sentry.captureRequestError).mockClear())

    it('sends one event per route per window, however many requests throw', () => {
      vi.useFakeTimers()
      try {
        for (let i = 0; i < 50; i++) captureRequestErrorThrottled(new Error(`junk ${i}`), req, ctx('/p/[slug]'))
        captureRequestErrorThrottled(new Error('other'), req, ctx('/create'))
        expect(Sentry.captureRequestError).toHaveBeenCalledTimes(2)
        vi.advanceTimersByTime(THROTTLE_MS)
        captureRequestErrorThrottled(new Error('later'), req, ctx('/p/[slug]'))
        expect(Sentry.captureRequestError).toHaveBeenCalledTimes(3)
      } finally {
        vi.useRealTimers()
      }
    })

    it('instrumentation.ts uses the throttled hook', () => {
      const src = readFileSync(new URL('../../src/instrumentation.ts', import.meta.url), 'utf8')
      expect(src).toMatch(/export const onRequestError = captureRequestErrorThrottled/)
    })
  })
})
