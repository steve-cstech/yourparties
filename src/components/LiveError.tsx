'use client'

import { useRevealOnShow } from './use-reveal'

// An error that screen readers announce. The `role="alert"` wrapper is always
// mounted and only its CONTENT changes: a live region inserted together with its
// text isn't reliably announced (the same principle as Toast's live regions).
// `id` lands on the message so a field can point `aria-describedby` at it while
// it's in error (see fieldErrorProps in src/lib/field-a11y.ts).
//
// The same message set twice in a row (a second refused submit) changes nothing
// in the page, so nothing is announced. A caller that refuses the same thing
// again passes a new `announceKey` (a counter it bumps per attempt): the message
// is re-inserted, which the region announces — as Toast does with its keyed child.
//
// A message that appears out of sight (under the sticky bar at the bottom of a
// phone screen) scrolls itself into view: see useRevealOnShow.
export function LiveError({
  error,
  id,
  className,
  announceKey,
}: {
  error: string | null | false | undefined
  id?: string
  className?: string
  announceKey?: number
}) {
  const ref = useRevealOnShow<HTMLDivElement>(error, announceKey)
  return (
    <div role="alert" ref={ref}>
      {error ? (
        <p key={announceKey} id={id} className={className ? `error ${className}` : 'error'}>
          {error}
        </p>
      ) : null}
    </div>
  )
}
