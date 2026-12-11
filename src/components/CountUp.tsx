'use client'

import { useEffect, useRef, useState } from 'react'

// One-shot 400ms ease-out count from 0 on mount, then tracks the live value.
// tabular-nums (set on .stat__num) keeps layout stable. After the initial
// animation — and for reduced-motion users — the value updates instantly, so
// host actions that revalidate in place (no remount) stay in sync.
export function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(value)
  const ran = useRef(false)

  useEffect(() => {
    // Subsequent prop changes (in-place revalidate) reflect immediately.
    if (ran.current) {
      setShown(value)
      return
    }
    ran.current = true
    if (value === 0) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let raf = 0
    const t0 = performance.now()
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / 400)
      setShown(Math.round(value * (1 - (1 - p) ** 3)))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    setShown(0)
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value])

  return <>{shown}</>
}
