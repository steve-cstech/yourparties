'use client'

import { useSyncExternalStore, type ReactNode } from 'react'

const noop = () => () => {}

// A submit button that stays disabled until the page has hydrated. Pages whose URL
// carries a capability (/auth/*, /email/*, /unsubscribe) send
// `Referrer-Policy: no-referrer`, so a form posted natively before hydration goes out
// with `Origin: null` and Next refuses it as a forged Server Action (a 500 dead end).
// After hydration React posts the action with fetch, which sends the real origin.
// The server snapshot is false and the client's true, so the button is enabled in the
// commit right after hydration. `disabled` (not aria-disabled) is right here: nothing
// can have focused it yet, and it must block the browser's own submit.
export function ReadySubmit({ className, children }: { className?: string; children: ReactNode }) {
  const ready = useSyncExternalStore(noop, () => true, () => false)
  return (
    <>
      <button className={className} type="submit" disabled={!ready}>
        {children}
      </button>
      <noscript>
        <p className="hint">This button needs JavaScript. Turn it on in your browser, then reload this page.</p>
      </noscript>
    </>
  )
}
