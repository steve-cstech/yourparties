// Gesture and spring maths for fluid UI (the host's icon sheet). Client-safe,
// pure, no imports.
//
// Springs are described the way Apple's design talks describe them: a damping
// ratio (always 1 here — critically damped, no bounce) and a `response`, the
// time in seconds the spring takes to get most of the way. Positions are
// displacements from the target, so the target is always 0.

/** Angular frequency for a spring whose response (undamped period) is `response` seconds. */
export function omegaFor(response: number): number {
  return (2 * Math.PI) / response
}

/**
 * A critically damped spring, `t` seconds after it started at displacement
 * `x0` moving at `v0` (units/s): closed form, so it doesn't drift with the
 * frame rate. x(t) = (x0 + (v0 + ωx0)t)·e^(−ωt).
 */
export function springAt(t: number, x0: number, v0: number, omega: number): { x: number; v: number } {
  if (t === 0) return { x: x0, v: v0 }
  const b = v0 + omega * x0
  const decay = Math.exp(-omega * t)
  return { x: (x0 + b * t) * decay, v: (v0 - omega * b * t) * decay }
}

/** Close enough to the target, slowly enough, to stop animating. */
export function isSettled({ x, v }: { x: number; v: number }): boolean {
  return Math.abs(x) < 0.5 && Math.abs(v) < 10
}

/**
 * How far a release at `velocity` px/s would carry with scroll-like
 * deceleration (Apple's projection: `(v/1000)·d/(1−d)`). Snap targets are then
 * chosen from where the gesture was GOING, not where the finger let go.
 */
export function project(velocity: number, decelerationRate = 0.998): number {
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate)
}

/** Past an edge, follow the finger less and less: resistance, not a hard stop. */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot))
}

export interface Sample {
  t: number // ms
  y: number // px
}

const WINDOW_MS = 100
const STALE_MS = 50

/**
 * Release velocity in px/s from recent pointer samples: the change over the
 * last 100ms of movement. If the finger had stopped (no sample in the last
 * 50ms before `now`), it is 0 — a pause before letting go is not a flick.
 */
export function velocityFrom(samples: readonly Sample[], now: number): number {
  if (samples.length < 2) return 0
  const last = samples[samples.length - 1]
  if (now - last.t > STALE_MS) return 0
  const first = samples.find((s) => s.t >= last.t - WINDOW_MS) ?? samples[0]
  const dt = last.t - first.t
  return dt > 0 ? ((last.y - first.y) / dt) * 1000 : 0
}
