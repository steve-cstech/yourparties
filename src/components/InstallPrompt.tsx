'use client'

import { useEffect, useState } from 'react'

// "Add to home screen" — hosts only (rendered from the host dashboard, never the
// guest page: a guest who is about to leave doesn't want an install prompt).
//
// Chromium fires `beforeinstallprompt` when the app is installable; we stash the
// event and show a button, because calling prompt() later still needs the event.
// Safari/iOS never fires it — there we show the manual Share → "Add to Home Screen"
// hint instead, but only on iOS, and only once dismissed-forever logic says so.
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
}

const DISMISS_KEY = 'yp_install_dismissed'

// The event outlives any one mounted prompt: the dashboard swaps its rail note for
// the mobile one when the layout settles, and Chrome fires the event only once per
// page load, so a prompt mounted after it fired picks it up from here. Cleared the
// moment it is used — prompt() can only be called once per event.
let stashed: BeforeInstallPromptEvent | null = null

// variant 'note' is the host rail's dashed one-liner; 'card' the original card.
export function InstallPrompt({ variant = 'card' }: { variant?: 'card' | 'note' } = {}) {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null)
  const [showIosHint, setShowIosHint] = useState(false)
  const [hidden, setHidden] = useState(true)

  useEffect(() => {
    // Already installed (standalone) or previously dismissed: never nag.
    try {
      if (localStorage.getItem(DISMISS_KEY)) return
    } catch {
      /* private mode: show it this session */
    }
    if (window.matchMedia('(display-mode: standalone)').matches) return

    if (stashed) {
      setDeferred(stashed)
      setHidden(false)
    }
    const onPrompt = (e: Event) => {
      e.preventDefault() // stop Chrome's own mini-infobar; we render our own
      stashed = e as BeforeInstallPromptEvent
      setDeferred(stashed)
      setHidden(false)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)

    // iOS Safari: no event, no programmatic install. Detect it and show the hint.
    const ua = navigator.userAgent
    const isIos = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && 'ontouchend' in document)
    const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua)
    if (isIos && isSafari && !('standalone' in navigator && (navigator as { standalone?: boolean }).standalone)) {
      setShowIosHint(true)
      setHidden(false)
    }

    return () => window.removeEventListener('beforeinstallprompt', onPrompt)
  }, [])

  const dismiss = () => {
    setHidden(true)
    try {
      localStorage.setItem(DISMISS_KEY, '1')
    } catch {
      /* ignore */
    }
  }

  const install = async () => {
    const event = deferred
    if (!event) return
    // Forget the event before awaiting: it can't be prompted twice, and a second
    // tap while the browser's dialog is up must find nothing to call.
    stashed = null
    setDeferred(null)
    setHidden(true) // whether or not they accept, don't ask again this session
    try {
      await event.prompt()
    } catch {
      /* already used, or the browser refused (no user gesture): nothing to do */
    }
  }

  if (hidden) return null

  if (variant === 'note') {
    return (
      <aside className="install install--note" aria-label="Install the app">
        <p className="install__text">
          {showIosHint ? (
            <>
              Keep this on your phone — tap <strong>Share</strong>, then{' '}
              <strong>Add to Home Screen</strong>.
            </>
          ) : deferred ? (
            <>
              Keep this on your phone —{' '}
              <button type="button" className="link-btn" onClick={install}>
                add to home screen
              </button>
            </>
          ) : (
            <>Keep this on your phone — add it to your home screen.</>
          )}
        </p>
        <button type="button" className="install__x" aria-label="Dismiss" onClick={dismiss}>
          ✕
        </button>
      </aside>
    )
  }

  return (
    <section className="card install" aria-label="Install the app">
      <h2 className="card__title">Keep YourParties on your phone</h2>
      {showIosHint ? (
        <p className="muted" style={{ marginTop: 0 }}>
          Tap <strong>Share</strong> then <strong>Add to Home Screen</strong> to open your parties
          like an app.
        </p>
      ) : (
        <p className="muted" style={{ marginTop: 0 }}>
          Add it to your home screen to get back to your parties in one tap.
        </p>
      )}
      <div className="row" style={{ marginTop: 12 }}>
        {deferred && (
          <button className="btn btn-primary" type="button" onClick={install}>
            Add to home screen
          </button>
        )}
        <button className="btn btn-ghost" type="button" onClick={dismiss}>
          Not now
        </button>
      </div>
    </section>
  )
}
