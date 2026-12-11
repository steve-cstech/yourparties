import { describe, expect, it } from 'vitest'
import { isSettled, omegaFor, project, rubberband, springAt, velocityFrom } from '@/lib/motion'

describe('springAt (critically damped)', () => {
  const ω = omegaFor(0.35)

  it('starts where it is, moving as it was', () => {
    expect(springAt(0, 120, -300, ω)).toEqual({ x: 120, v: -300 })
  })

  it('settles on the target', () => {
    const end = springAt(2, 120, 0, ω)
    expect(Math.abs(end.x)).toBeLessThan(0.5)
    expect(isSettled(end)).toBe(true)
  })

  it('never overshoots from rest (critical damping: no bounce)', () => {
    for (let t = 0; t < 1.5; t += 0.01) expect(springAt(t, 120, 0, ω).x).toBeGreaterThanOrEqual(0)
  })

  it('carries a release velocity: a flick toward the target arrives sooner than a release from rest', () => {
    const fromRest = springAt(0.1, 200, 0, ω).x
    const flicked = springAt(0.1, 200, -1500, ω).x
    expect(flicked).toBeLessThan(fromRest)
  })

  it('reports a velocity consistent with the position', () => {
    const t = 0.12
    const dt = 1e-5
    const numeric = (springAt(t + dt, 80, 400, ω).x - springAt(t - dt, 80, 400, ω).x) / (2 * dt)
    expect(springAt(t, 80, 400, ω).v).toBeCloseTo(numeric, 3)
  })

  it('a smaller response is a stiffer spring', () => {
    expect(omegaFor(0.2)).toBeGreaterThan(omegaFor(0.4))
  })
})

describe('project (where a flick comes to rest)', () => {
  it('uses the scroll-deceleration form: 1000px/s travels ~499px at 0.998', () => {
    expect(project(1000)).toBeCloseTo(499, 0)
  })
  it('keeps the direction and is zero at rest', () => {
    expect(project(-800)).toBeLessThan(0)
    expect(project(0)).toBe(0)
  })
})

describe('rubberband', () => {
  it('follows less and less the further past the edge', () => {
    const a = rubberband(20, 400)
    const b = rubberband(200, 400)
    expect(a).toBeGreaterThan(0)
    expect(a).toBeLessThan(20)
    expect(b - a).toBeLessThan(180)
  })
  it('keeps the sign and never passes the dimension', () => {
    expect(rubberband(-50, 300)).toBeLessThan(0)
    expect(Math.abs(rubberband(1e6, 300))).toBeLessThan(300)
  })
})

describe('velocityFrom (release velocity from pointer history)', () => {
  it('measures over the last 100ms, in px/s', () => {
    const samples = [
      { t: 0, y: 0 },
      { t: 200, y: 10 },
      { t: 250, y: 30 },
      { t: 300, y: 60 },
    ]
    expect(velocityFrom(samples, 300)).toBeCloseTo(((60 - 10) / 100) * 1000, 5)
  })
  it('is zero when the finger stopped before letting go', () => {
    expect(velocityFrom([{ t: 0, y: 0 }, { t: 40, y: 50 }], 120)).toBe(0)
  })
  it('is zero with fewer than two samples', () => {
    expect(velocityFrom([{ t: 0, y: 0 }], 0)).toBe(0)
  })
})
