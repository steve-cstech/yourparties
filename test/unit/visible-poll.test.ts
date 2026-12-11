import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startVisiblePoll, type PollDocument, type PollConnection } from '../../src/lib/visible-poll'

function fakeDoc(initial: 'visible' | 'hidden') {
  let state: string = initial
  const listeners = new Set<() => void>()
  const doc: PollDocument = {
    get visibilityState() {
      return state
    },
    addEventListener: (_t, l) => void listeners.add(l),
    removeEventListener: (_t, l) => void listeners.delete(l),
  }
  const set = (next: 'visible' | 'hidden') => {
    state = next
    for (const l of listeners) l()
  }
  return { doc, set, listeners }
}

function fakeConnection(initial: boolean) {
  let online = initial
  const listeners = new Set<() => void>()
  const conn: PollConnection = {
    get onLine() {
      return online
    },
    addEventListener: (_t, l) => void listeners.add(l),
    removeEventListener: (_t, l) => void listeners.delete(l),
  }
  const set = (next: boolean) => {
    online = next
    // The browser fires 'online' only on the way back; 'offline' needs nothing.
    if (next) for (const l of listeners) l()
  }
  return { conn, set, listeners }
}

describe('startVisiblePoll', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('refreshes every interval while the tab is visible', () => {
    const refresh = vi.fn()
    const { doc } = fakeDoc('visible')
    startVisiblePoll({ intervalMs: 4000, refresh, doc })
    expect(refresh).not.toHaveBeenCalled()
    vi.advanceTimersByTime(12_000)
    expect(refresh).toHaveBeenCalledTimes(3)
  })

  it('does not refresh while the tab is hidden', () => {
    const refresh = vi.fn()
    const { doc, set } = fakeDoc('visible')
    startVisiblePoll({ intervalMs: 4000, refresh, doc })
    set('hidden')
    vi.advanceTimersByTime(60_000)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('a page that loads hidden waits until it is shown', () => {
    const refresh = vi.fn()
    const { doc, set } = fakeDoc('hidden')
    startVisiblePoll({ intervalMs: 4000, refresh, doc })
    vi.advanceTimersByTime(60_000)
    expect(refresh).not.toHaveBeenCalled()
    set('visible')
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('coming back refreshes once at once, then resumes from there', () => {
    const refresh = vi.fn()
    const { doc, set } = fakeDoc('visible')
    startVisiblePoll({ intervalMs: 4000, refresh, doc })
    vi.advanceTimersByTime(3000)
    set('hidden')
    vi.advanceTimersByTime(30_000)
    set('visible')
    expect(refresh).toHaveBeenCalledTimes(1)
    // The interval restarts from the catch-up refresh: no second one 1s later.
    vi.advanceTimersByTime(3999)
    expect(refresh).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('stop clears the interval and the listener', () => {
    const refresh = vi.fn()
    const { doc, set, listeners } = fakeDoc('visible')
    const stop = startVisiblePoll({ intervalMs: 4000, refresh, doc })
    stop()
    expect(listeners.size).toBe(0)
    set('hidden')
    set('visible')
    vi.advanceTimersByTime(60_000)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('skips ticks while offline, so a failed refresh never replaces the page', () => {
    const refresh = vi.fn()
    const { doc } = fakeDoc('visible')
    const { conn, set } = fakeConnection(true)
    startVisiblePoll({ intervalMs: 4000, refresh, doc, connection: conn })
    set(false)
    vi.advanceTimersByTime(60_000)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('refreshes once when the connection returns, then resumes from there', () => {
    const refresh = vi.fn()
    const { doc } = fakeDoc('visible')
    const { conn, set } = fakeConnection(false)
    startVisiblePoll({ intervalMs: 4000, refresh, doc, connection: conn })
    vi.advanceTimersByTime(30_000)
    expect(refresh).not.toHaveBeenCalled()
    set(true)
    expect(refresh).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(3999)
    expect(refresh).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('a connection that returns while the tab is hidden waits for the tab', () => {
    const refresh = vi.fn()
    const { doc, set: setVis } = fakeDoc('hidden')
    const { conn, set } = fakeConnection(false)
    startVisiblePoll({ intervalMs: 4000, refresh, doc, connection: conn })
    set(true)
    vi.advanceTimersByTime(60_000)
    expect(refresh).not.toHaveBeenCalled()
    setVis('visible')
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('coming back to the tab while offline does not refresh', () => {
    const refresh = vi.fn()
    const { doc, set: setVis } = fakeDoc('hidden')
    const { conn } = fakeConnection(false)
    startVisiblePoll({ intervalMs: 4000, refresh, doc, connection: conn })
    setVis('visible')
    vi.advanceTimersByTime(60_000)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('stop removes the online listener too', () => {
    const refresh = vi.fn()
    const { doc } = fakeDoc('visible')
    const { conn, listeners } = fakeConnection(true)
    const stop = startVisiblePoll({ intervalMs: 4000, refresh, doc, connection: conn })
    expect(listeners.size).toBe(1)
    stop()
    expect(listeners.size).toBe(0)
  })
})
