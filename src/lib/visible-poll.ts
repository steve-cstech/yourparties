// Pure scheduling for the guest page's live refresh (Poller.tsx), with the
// document and timers passed in so it can be tested without a DOM.
//
// A hidden tab doesn't tick: nobody is looking, and every tick is a full
// Server Component render. When the tab comes back it refreshes once at once
// (the page may be minutes stale) and starts a fresh interval from there, so
// the catch-up refresh isn't followed by another a moment later.
//
// Offline, it doesn't tick either: a refresh that can't reach the server would
// replace the page with an error and lose what the guest had typed. When the
// connection returns ('online') it refreshes once and restarts the interval, as
// for a tab coming back. The connection is optional (tests and old callers).

export interface PollDocument {
  readonly visibilityState: string
  addEventListener(type: 'visibilitychange', listener: () => void): void
  removeEventListener(type: 'visibilitychange', listener: () => void): void
}

export interface PollConnection {
  readonly onLine: boolean
  addEventListener(type: 'online', listener: () => void): void
  removeEventListener(type: 'online', listener: () => void): void
}

export interface PollTimers {
  setInterval(fn: () => void, ms: number): unknown
  clearInterval(id: unknown): void
}

export function startVisiblePoll(opts: {
  intervalMs: number
  refresh: () => void
  doc: PollDocument
  connection?: PollConnection
  timers?: PollTimers
}): () => void {
  const { intervalMs, refresh, doc, connection } = opts
  const timers: PollTimers = opts.timers ?? {
    setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
    clearInterval: (id) => globalThis.clearInterval(id as ReturnType<typeof setInterval>),
  }
  const hidden = () => doc.visibilityState === 'hidden'
  const offline = () => connection?.onLine === false

  let id: unknown = null
  const stop = () => {
    if (id !== null) timers.clearInterval(id)
    id = null
  }
  const start = () => {
    stop()
    id = timers.setInterval(() => {
      if (!hidden() && !offline()) refresh()
    }, intervalMs)
  }

  const onVisibility = () => {
    if (hidden()) {
      stop()
    } else {
      if (!offline()) refresh()
      start()
    }
  }
  const onOnline = () => {
    if (hidden()) return
    refresh()
    start()
  }

  if (!hidden()) start()
  doc.addEventListener('visibilitychange', onVisibility)
  connection?.addEventListener('online', onOnline)
  return () => {
    stop()
    doc.removeEventListener('visibilitychange', onVisibility)
    connection?.removeEventListener('online', onOnline)
  }
}
