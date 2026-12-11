'use client'

import { useEffect, useRef, type RefObject } from 'react'

// Why a popup was dismissed, so the caller can decide where focus goes:
// - 'outside': a pointerdown outside `ref` — the user is already somewhere else.
// - 'focus': focus moved outside `ref` (Tab past the last item, or a click on
//   something focusable) — it has already landed, so don't pull it back.
// - 'escape': the Escape key (only with `escape`) — focus is still inside, so
//   the caller usually hands it back to the button that opened the popup.
export type DismissReason = 'outside' | 'focus' | 'escape'

// While `open`, a pointerdown or focus outside `ref` (and, with `escape`, the
// Escape key anywhere on the page) calls onDismiss with the reason.
export function useDismiss(
  open: boolean,
  ref: RefObject<HTMLElement | null>,
  onDismiss: (reason: DismissReason) => void,
  { escape = false }: { escape?: boolean } = {},
) {
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss
  useEffect(() => {
    if (!open) return
    const outside = (target: EventTarget | null) => !ref.current?.contains(target as Node)
    const onPointerDown = (e: PointerEvent) => {
      if (outside(e.target)) dismiss.current('outside')
    }
    const onFocusIn = (e: FocusEvent) => {
      if (outside(e.target)) dismiss.current('focus')
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss.current('escape')
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('focusin', onFocusIn)
    if (escape) document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, ref, escape])
}
