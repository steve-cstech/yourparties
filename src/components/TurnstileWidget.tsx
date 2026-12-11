'use client'

import { useEffect, useRef } from 'react'

// Cloudflare Turnstile, rendered ONLY when the server decided this IP needs it
// (captchaRequiredForIp). A normal host never loads Cloudflare's script at all.
//
// Explicit rendering rather than the implicit `.cf-turnstile` scan: this component can
// mount after the script has already loaded (the widget appears when a suspicious IP
// is bounced back to /create), and implicit rendering only scans once.
declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: { sitekey: string; theme?: 'light' | 'dark' | 'auto' }) => string
    }
  }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

// One promise for the page, however many widgets mount: the script is only injected
// once and every caller awaits the same load.
let scriptPromise: Promise<void> | null = null

function loadTurnstile(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  if (window.turnstile) return Promise.resolve()
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`)
    if (existing) {
      existing.addEventListener('load', () => resolve())
      existing.addEventListener('error', () => reject(new Error('turnstile failed to load')))
      return
    }
    const s = document.createElement('script')
    s.src = SCRIPT_SRC
    s.async = true
    s.defer = true
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('turnstile failed to load'))
    document.head.appendChild(s)
  })
  return scriptPromise
}

export function TurnstileWidget({ siteKey }: { siteKey: string }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    let observer: IntersectionObserver | null = null

    const render = () => {
      void loadTurnstile()
        .then(() => {
          // The div is inside the form, so Turnstile appends its hidden
          // `cf-turnstile-response` input there and the form submit carries the token.
          if (!cancelled && ref.current && window.turnstile) {
            window.turnstile.render(ref.current, { sitekey: siteKey, theme: 'light' })
          }
        })
        .catch(() => {
          // Script blocked (ad-blocker, offline). The server will refuse the submission
          // with a clear message rather than silently accepting it.
        })
    }

    // This component can mount inside a display:none subtree.
    // Cloudflare challenges rendered while invisible are unreliable (blank/zero-height
    // iframe, token never issued), so wait until the container is actually on screen
    // before loading the script and rendering. For the always-visible form copy the
    // observer fires immediately, so it behaves the same.
    if (ref.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            observer?.disconnect()
            render()
          }
        },
        // The container has no intrinsic height until Turnstile fills it.
        { rootMargin: '64px' },
      )
      observer.observe(ref.current)
    } else {
      render()
    }

    return () => {
      cancelled = true
      observer?.disconnect()
    }
  }, [siteKey])

  return (
    <div className="turnstile-wrap">
      <div ref={ref} />
      <p className="hint">
        We ask for this only when a lot of parties are created from the same connection.
      </p>
    </div>
  )
}
