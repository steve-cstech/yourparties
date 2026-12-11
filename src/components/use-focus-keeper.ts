'use client'

import { useCallback, useLayoutEffect, useRef } from 'react'
import { focusStep, targetState } from '@/lib/focus-keeper'

// Keeps keyboard focus on the row when the control that held it goes away.
// `keep(origin, target, fallback?)` notes the control the guest used and where
// focus should land once it has gone; after every render of the owning
// component (a no-deps layout effect, so before paint) the pending move is
// checked against focusStep: it waits while the origin is still in the page or
// the target is briefly disabled, gives up if the guest has moved focus
// elsewhere, and otherwise focuses the target (or the fallback). One pending
// move per component; a new keep() replaces it, cancel() drops it.
type Find = () => HTMLElement | null

export function useFocusKeeper() {
  const pending = useRef<{ origin: Element | null; find: Find } | null>(null)

  useLayoutEffect(() => {
    const p = pending.current
    if (!p) return
    const active = document.activeElement
    const target = p.find()
    const step = focusStep({
      originConnected: !!p.origin?.isConnected,
      focusElsewhere: !!active && active !== document.body && active !== p.origin,
      target: targetState(
        target as (HTMLElement & { disabled?: boolean }) | null,
        !!target?.closest('[inert], [hidden]'),
      ),
    })
    if (step === 'wait') return
    pending.current = null
    if (step === 'focus') target?.focus()
  })

  const keep = useCallback((origin: Element | null, target: Find, fallback?: Find) => {
    pending.current = { origin, find: () => target() ?? fallback?.() ?? null }
  }, [])
  const cancel = useCallback(() => {
    pending.current = null
  }, [])
  return { keep, cancel }
}

// The control to land on after `row` is removed from a list: the first of the
// rows after it, then the rows before it (nearest first), still in the page and
// holding a `selector` match. Noted now, read later — the HostAdmin
// keepFocusNear approach.
export function nearestIn(row: Element | null, selector: string): Find {
  const near: Element[] = []
  for (let el = row?.nextElementSibling; el; el = el.nextElementSibling) near.push(el)
  for (let el = row?.previousElementSibling; el; el = el.previousElementSibling) near.push(el)
  return () => {
    for (const el of near) {
      if (!el.isConnected) continue
      const hit = el.querySelector<HTMLElement>(selector)
      if (hit) return hit
    }
    return null
  }
}

// A ref callback that focuses its element when it mounts: for a confirmation
// that replaces the form the guest just submitted (the focused button goes with
// it). Module-level, so its identity never changes and it fires once per mount.
export function focusOnMount(el: HTMLElement | null) {
  el?.focus()
}
