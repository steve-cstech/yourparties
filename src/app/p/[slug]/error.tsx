'use client' // Error boundaries must be Client Components

import { useEffect } from 'react'
import { delayBeforeRetry, noteRetry, type RetryLog } from '@/lib/retry-backoff'

// The error boundary for everything under /p/[slug]: the guest page, its recap, the
// report page and both host dashboards. It catches a read that failed after its one
// retry (loadGuestData's PartyReadError — a database hiccup, which must not read as
// "party not found") and a refresh that failed mid-flight, and keeps the visitor on
// the party's address. Not every first lookup throws: the report page and the host
// dashboards still turn a failed party lookup into a 404. The server already
// reported the error; nothing here is logged or shown from it (in production its
// message is replaced anyway).
//
// Next 16.3+ passes `retry`, which re-fetches and re-renders the segment. Open tabs
// recover by themselves: retries back off (5s, 10s, 30s, then every minute), are
// skipped while the tab is hidden or offline, and one runs straight away when the
// tab is shown again or the connection returns. A failed retry rebuilds this
// component from scratch, so the count lives in RETRY_LOG, outside it, keyed by
// address (retry-backoff.ts). A tap on Try again doesn't count toward it.
const RETRY_LOG: RetryLog = new Map()

export default function PartyError({ retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    const key = location.pathname
    const canTry = () => document.visibilityState !== 'hidden' && navigator.onLine
    let id: ReturnType<typeof setTimeout> | undefined
    const tryNow = () => {
      noteRetry(RETRY_LOG, key, Date.now())
      retry()
    }
    const schedule = () => {
      clearTimeout(id)
      id = setTimeout(tick, delayBeforeRetry(RETRY_LOG, key, Date.now()))
    }
    // If the retry fails this component mounts again (and this timer is cleared);
    // the next one is scheduled here too, in case it stays mounted.
    const tick = () => {
      if (canTry()) tryNow()
      schedule()
    }
    // One return fires one retry: the pending timer goes first.
    const onBack = () => {
      if (!canTry()) return
      clearTimeout(id)
      tryNow()
      schedule()
    }
    schedule()
    window.addEventListener('online', onBack)
    document.addEventListener('visibilitychange', onBack)
    return () => {
      clearTimeout(id)
      window.removeEventListener('online', onBack)
      document.removeEventListener('visibilitychange', onBack)
    }
  }, [retry])

  return (
    <main className="shell">
      <div className="success" style={{ paddingTop: 64 }}>
        <h1 style={{ fontSize: '2.2rem' }}>Couldn&rsquo;t load the party</h1>
        <p className="muted" style={{ margin: '12px 0 24px' }}>
          Something went wrong on our side or with the connection. We&rsquo;ll keep trying, or you can
          try again now.
        </p>
        <button type="button" className="btn btn-primary btn-lg" onClick={() => retry()}>
          Try again
        </button>
      </div>
    </main>
  )
}
