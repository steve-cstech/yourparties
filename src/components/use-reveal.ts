'use client'

import { useEffect, useRef } from 'react'

// A message that appears below the control that caused it — a refused RSVP, a
// form error, a revealed row — can land under a fixed bottom bar (the guest
// page's sticky "make yours" button, the host tab bar) where nobody sees it.
// When `show` turns truthy (or `key` changes while it is), scroll the element
// into view by the nearest edge: nothing moves if it is already in view, and
// the html `scroll-padding-bottom` each bar sets keeps it clear of the bar.
// Focus is not touched; screen readers get the message from its live region.
export function useRevealOnShow<T extends HTMLElement>(show: unknown, key?: unknown) {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (show) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [show, key])
  return ref
}
