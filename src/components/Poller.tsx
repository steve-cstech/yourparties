'use client'

import { startTransition, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { startVisiblePoll } from '@/lib/visible-poll'

// Live updates without a second read path: a soft refresh re-runs the guest
// Server Component through the same capability resolution. Preserves form input.
// Paused while the tab is hidden; coming back refreshes once straight away
// (startVisiblePoll). Offline it skips its ticks (a failed refresh would replace
// the page and lose typed text) and refreshes once when the connection returns.
// Each refresh is a transition, so one landing while the
// guest taps something stays interruptible instead of blocking the tap.
export function Poller({ intervalMs = 4000 }: { intervalMs?: number }) {
  const router = useRouter()
  useEffect(
    () =>
      startVisiblePoll({
        intervalMs,
        refresh: () => startTransition(() => router.refresh()),
        doc: document,
        // navigator.onLine says offline reliably; 'online' fires on window.
        connection: {
          get onLine() {
            return navigator.onLine
          },
          addEventListener: (type, listener) => window.addEventListener(type, listener),
          removeEventListener: (type, listener) => window.removeEventListener(type, listener),
        },
      }),
    [router, intervalMs],
  )
  return null
}
