'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toastAnnouncement } from '@/lib/toast-announce'

// The host dashboard's feedback: toasts pinned above the bottom edge (and
// above the mobile tab bar), so the result of a tap is visible wherever the
// host is on the page. They replace a status line at the top of the panel
// that was often scrolled out of view, and that showed errors in green.
//
// Two independent slots, stacked:
// - status: a confirmation, or a removal's "… removed · Undo". A plain
//   confirmation hides after STATUS_MS (the clock stops while it is hovered or
//   focused); an Undo lives as long as its owner says, and the owner hears
//   about hover/focus through onHoldChange to pause its own timer.
// - error: stays until dismissed or replaced. Its own slot, so an error can
//   never knock an Undo off the screen.
// What is announced is kept apart from what is shown. Two visually hidden live
// regions, always mounted (a region inserted together with its text is often
// not announced) — role="alert" for errors, role="status" otherwise — carry only
// toastAnnouncement(msg): the text, plus "Actions available." when there's an
// Undo, never the buttons' labels. Each message goes in as a keyed child, so a
// repeat of the same words (a second "Item removed") is re-inserted and read
// again. The visible stack is a plain region named "Notifications" that a
// screen-reader user can jump to, to reach the Undo.
// A toast that goes away while focus is inside it (its × or Undo) hands focus
// back to wherever it came from, or to `onFocusLost` if that has gone too —
// never to <body>.

export type ToastMsg = {
  text: string
  action?: { label: string; onAction: () => void }
}

const STATUS_MS = 4000
// Upper bound on the exit animation, in case animationend never arrives.
const EXIT_MS = 400

export function Toast({
  status,
  error,
  onCloseStatus,
  onCloseError,
  onHoldChange,
  onFocusLost,
}: {
  status: ToastMsg | null
  error: string | null
  onCloseStatus: () => void
  onCloseError: () => void
  onHoldChange?: (held: boolean) => void
  onFocusLost?: () => void
}) {
  // One object per error, not per render: the slot treats a new object as a new message.
  const errorMsg = useMemo(() => (error === null ? null : { text: error }), [error])
  const errorKey = useMessageKey(errorMsg)
  const statusKey = useMessageKey(status)
  return (
    <div className="toast-stack">
      <div role="alert" className="sr-only">
        {errorMsg && <span key={errorKey}>{toastAnnouncement(errorMsg)}</span>}
      </div>
      <div role="status" className="sr-only">
        {status && <span key={statusKey}>{toastAnnouncement(status)}</span>}
      </div>
      <div role="region" aria-label="Notifications" className="toast-regions">
        <div className="toast-region">
          <ToastSlot msg={errorMsg} error onClose={onCloseError} onFocusLost={onFocusLost} />
        </div>
        <div className="toast-region">
          <ToastSlot msg={status} onClose={onCloseStatus} onHoldChange={onHoldChange} onFocusLost={onFocusLost} />
        </div>
      </div>
    </div>
  )
}

// A number that changes whenever a new message object arrives (even one with
// the same words), for keying its announcement. Derived during render — the
// "store info from previous renders" pattern — so it lands in the same commit.
function useMessageKey(msg: object | null): number {
  const [seen, setSeen] = useState<{ msg: object | null; n: number }>({ msg, n: 0 })
  if (seen.msg !== msg) {
    const next = { msg, n: seen.n + 1 }
    setSeen(next)
    return next.n
  }
  return seen.n
}

function ToastSlot({
  msg,
  error = false,
  onClose,
  onHoldChange,
  onFocusLost,
}: {
  msg: ToastMsg | null
  error?: boolean
  onClose: () => void
  onHoldChange?: (held: boolean) => void
  onFocusLost?: () => void
}) {
  // What is on screen: the current message, or the previous one while it leaves.
  const [shown, setShown] = useState<{ msg: ToastMsg; leaving: boolean } | null>(null)
  const [held, setHeld] = useState(false)
  const close = useRef(onClose)
  close.current = onClose
  const hold = useRef(onHoldChange)
  hold.current = onHoldChange
  const lost = useRef(onFocusLost)
  lost.current = onFocusLost
  const toastRef = useRef<HTMLDivElement>(null)
  // Where focus was before it entered this toast.
  const returnTo = useRef<HTMLElement | null>(null)

  // Going away with focus inside: the leaving toast is inert, which would drop
  // focus to <body>. A layout effect, so this runs before that render.
  useLayoutEffect(() => {
    if (msg || !toastRef.current?.contains(document.activeElement)) return
    const back = returnTo.current
    returnTo.current = null
    if (back?.isConnected && !back.closest('[inert]') && !(back as HTMLButtonElement).disabled) back.focus()
    else lost.current?.()
  }, [msg])

  useEffect(() => {
    if (msg) {
      setShown({ msg, leaving: false })
      return
    }
    setShown((s) => (s ? { ...s, leaving: true } : null))
    const t = setTimeout(() => setShown((s) => (s?.leaving ? null : s)), EXIT_MS)
    return () => clearTimeout(t)
  }, [msg])

  // A new message starts un-held, whatever the pointer was doing to the last one.
  useEffect(() => {
    setHeld(false)
  }, [msg])

  useEffect(() => {
    hold.current?.(held)
  }, [held])

  useEffect(() => {
    if (!msg || error || msg.action || held) return
    const t = setTimeout(() => close.current(), STATUS_MS)
    return () => clearTimeout(t)
  }, [msg, error, held])

  if (!shown) return null
  const { msg: m, leaving } = shown
  return (
    <div
      ref={toastRef}
      className={`toast${error ? ' toast--error' : ''}`}
      data-state={leaving ? 'leaving' : 'shown'}
      // A leaving toast can't be clicked or focused (its Undo is already gone).
      inert={leaving || undefined}
      onAnimationEnd={() => {
        if (leaving) setShown((s) => (s?.leaving ? null : s))
      }}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={(e) => {
        setHeld(true)
        const from = e.relatedTarget as HTMLElement | null
        if (from && !e.currentTarget.contains(from)) returnTo.current = from
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false)
      }}
    >
      <span className="toast__text">{m.text}</span>
      {m.action && (
        <button type="button" className="toast__action" onClick={m.action.onAction}>
          {m.action.label}
        </button>
      )}
      {(error || m.action) && (
        <button type="button" className="toast__close" aria-label="Dismiss" onClick={() => close.current()}>
          ×
        </button>
      )}
    </div>
  )
}
