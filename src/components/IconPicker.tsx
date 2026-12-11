'use client'

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type SyntheticEvent,
} from 'react'
import { ITEM_ICONS } from './icons'
import { useDismiss } from './use-dismiss'
import { MOBILE_QUERY, useMediaQuery } from './use-media-query'
import { ITEM_ICON_KEYS, ITEM_ICON_LABELS, type ItemIconKey } from '@/lib/item-icons'
import { isSettled, omegaFor, project, rubberband, springAt, velocityFrom, type Sample } from '@/lib/motion'

const CELLS = ITEM_ICON_KEYS.map((key) => ({ key, Icon: ITEM_ICONS[key], label: ITEM_ICON_LABELS[key] }))

// The bottom sheet's motion (mobile only). It is a critically damped spring
// (no bounce: the sheet isn't thrown open) that always starts from where the
// sheet IS, so a tap on the trigger mid-close, or a grab mid-open, picks it up
// without a jump. Dragging the grabber moves it 1:1; on release the gesture's
// velocity is projected forward, and the sheet closes if it was heading past
// half its height — a flick closes it, a slow drag that stops short springs
// back, carrying the finger's speed either way.
const SHEET_RESPONSE = 0.35
const DRAG_SLOP = 10

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

// The host's bring-list icon picker: a 46px (add row) or 36px (existing row) icon
// button that opens a listbox — a popover on desktop, a bottom sheet on mobile.
// The sheet is a real modal: a <dialog> opened with showModal(), so the page
// behind it is inert (Tab stays in the sheet, a screen reader can't wander off
// it) and Esc / Android back arrive as its `cancel` event.
//
// `value === null` means the host hasn't chosen: the trigger shows `guess`, so the
// add row re-guesses on every keystroke until they pick. Rendered in place, not in
// a portal — the host panels don't clip overflow, so a portal would only add
// focus/scroll complications.
export function IconPicker({
  value,
  guess,
  onChange,
  size = 46,
  disabled = false,
}: {
  value: ItemIconKey | null
  guess: ItemIconKey
  onChange: (key: ItemIconKey) => void
  size?: 46 | 36
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  // The sheet stays in the DOM while it animates away; `open` is the intent.
  const [exiting, setExiting] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const scrimRef = useRef<HTMLDivElement>(null)
  // Set by close(): hand focus back to the trigger once the popup has gone.
  // Deferred to the layout effect below, because while the sheet is modal the
  // trigger is inert and can't take focus.
  const restoreFocus = useRef(false)
  const titleId = useId()
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([])
  const current = value ?? guess
  // Read at open time, so typing in the add row's name field can't yank focus.
  const currentRef = useRef(current)
  currentRef.current = current

  // The two variants have different DOM (the sheet prints a label under each
  // cell), so this has to be a media query in JS, not CSS alone.
  const mobile = useMediaQuery(MOBILE_QUERY)
  const sheetPresent = mobile && (open || exiting)

  // Desktop: an outside click or focus leaving closes the popover, without
  // pulling focus back to the trigger — the host has already put it somewhere
  // else. The mobile sheet is modal, so nothing outside it can be clicked or
  // focused: its scrim, Done, Esc, a pick or a drag close it instead.
  useDismiss(open && !mobile, wrapRef, () => close({ restore: false }))

  // The sheet is modal while `open`; leaving, it drops out of the top layer at
  // once (so the page takes taps and focus again) and CSS keeps it painted
  // while the spring carries it away. No body scroll lock: the scrim takes no
  // touch scrolling, and the dialog and sheet contain their own overscroll.
  // Also runs on a breakpoint change, which swaps the popover for the dialog.
  useLayoutEffect(() => {
    const d = dialogRef.current
    if (d) {
      if (open && !d.open) d.showModal()
      else if (!open && d.open) d.close()
    }
    if (!open && restoreFocus.current) {
      restoreFocus.current = false
      triggerRef.current?.focus()
    }
  }, [open, mobile])

  // Opening puts focus on the current cell, so the arrows start from there —
  // and again when a breakpoint change swaps one variant for the other.
  useEffect(() => {
    if (!open) return
    const i = Math.max(0, ITEM_ICON_KEYS.indexOf(currentRef.current))
    cellRefs.current[i]?.focus()
  }, [open, mobile])

  // --- sheet motion -------------------------------------------------------
  // `offset` is the sheet's displacement below its open position, in px.
  const offset = useRef<number | null>(null)
  const frame = useRef<number | null>(null)
  // A velocity (px/s) handed from a drag release to the next animation.
  const handoff = useRef(0)

  const height = () => sheetRef.current?.offsetHeight ?? 0
  const place = useCallback((y: number) => {
    offset.current = y
    const h = sheetRef.current?.offsetHeight || 1
    if (sheetRef.current) sheetRef.current.style.transform = `translateY(${y}px)`
    if (scrimRef.current) scrimRef.current.style.opacity = String(Math.min(1, Math.max(0, 1 - y / h)))
  }, [])
  const stop = () => {
    if (frame.current != null) cancelAnimationFrame(frame.current)
    frame.current = null
  }
  const springTo = useCallback(
    (target: number, velocity: number, done?: () => void) => {
      stop()
      if (reducedMotion()) {
        place(target)
        done?.()
        return
      }
      const x0 = (offset.current ?? target) - target
      const omega = omegaFor(SHEET_RESPONSE)
      const t0 = performance.now()
      const step = (now: number) => {
        const s = springAt(Math.max(0, now - t0) / 1000, x0, velocity, omega)
        if (isSettled(s)) {
          place(target)
          frame.current = null
          done?.()
          return
        }
        place(target + s.x)
        frame.current = requestAnimationFrame(step)
      }
      frame.current = requestAnimationFrame(step)
    },
    [place],
  )

  // Drive the sheet whenever the intent changes. A fresh sheet starts just
  // below the screen; one already moving starts from where it is.
  useLayoutEffect(() => {
    if (!sheetPresent) {
      // The sheet has unmounted (closed, or the window grew past the mobile
      // breakpoint and swapped in the popover): stop the spring and forget the
      // offset, so the next sheet starts fresh from below the screen.
      stop()
      offset.current = null
      if (!mobile) setExiting(false)
      return
    }
    if (offset.current == null) place(height())
    const v = handoff.current
    handoff.current = 0
    if (open) springTo(0, v)
    else springTo(height(), v, () => setExiting(false))
  }, [open, mobile, sheetPresent, place, springTo])

  useEffect(() => stop, [])

  // `restore: false` for a dismissal that has already moved the host elsewhere
  // (outside click, focus leaving); everything else hands focus to the trigger.
  const close = ({ restore = true }: { restore?: boolean } = {}) => {
    if (!open) return
    setOpen(false)
    if (mobile) setExiting(true)
    restoreFocus.current = restore
  }

  // Esc or Android back: the browser would close the dialog on the spot; take
  // the same exit as every other way out (the spring) instead.
  const onCancel = (e: SyntheticEvent<HTMLDialogElement>) => {
    e.preventDefault()
    close()
  }
  // A dialog the browser closed anyway (Chrome stops honouring preventDefault
  // on a repeated Esc with no user activation in between): catch up with it.
  // Our own close() has already set `open` false, so it's a no-op then.
  const onDialogClose = () => close()

  const pick = (key: ItemIconKey) => {
    onChange(key)
    close()
  }

  // --- dragging the grabber ----------------------------------------------
  const drag = useRef<{ id: number; startY: number; from: number; active: boolean; samples: Sample[] } | null>(null)
  const onDragStart = (e: PointerEvent<HTMLDivElement>) => {
    if (!open || (e.pointerType === 'mouse' && e.button !== 0)) return
    // Done sits in the handle: a press on it is a tap, and capturing the pointer
    // here would steal its click.
    if ((e.target as Element).closest('button')) return
    stop() // a grab mid-animation takes the sheet from where it is
    // Captured on press, not after the slop: a tap that stops the opening spring
    // and lifts off outside the handle must still reach onDragEnd, or the sheet
    // would be left frozen half open.
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, startY: e.clientY, from: offset.current ?? 0, active: false, samples: [] }
  }
  const onDragMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    if (!d.active) {
      if (Math.abs(e.clientY - d.startY) < DRAG_SLOP) return
      // Committed to a drag: track from here, so the sheet doesn't jump by the slop.
      d.active = true
      d.startY = e.clientY
    }
    const raw = d.from + (e.clientY - d.startY)
    // Downwards it follows the finger; upwards, past fully open, it resists.
    place(raw >= 0 ? raw : rubberband(raw, height()))
    d.samples.push({ t: e.timeStamp, y: e.clientY })
    if (d.samples.length > 20) d.samples.shift()
  }
  const onDragEnd = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    if (!d.active) {
      // A tap that stopped the sheet mid-move: let it finish opening.
      if (frame.current == null && offset.current) springTo(0, 0)
      return
    }
    const velocity = e.type === 'pointercancel' ? 0 : velocityFrom(d.samples, e.timeStamp)
    const resting = (offset.current ?? 0) + project(velocity)
    if (resting > height() / 2) {
      handoff.current = velocity
      close()
    } else {
      springTo(0, velocity)
    }
  }

  // Arrows roam the grid in place (a 13-cell tab order would be tedious); each cell
  // is a real button, so Enter/Space pick natively. Up/Down step by a whole visual
  // row: the popover is a fixed 6-wide grid but the sheet is auto-fill, so its
  // column count depends on the viewport — read it from the rendered grid.
  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // On mobile, Escape is the dialog's cancel event; claiming the keydown here
    // would stop the browser from firing it.
    if (e.key === 'Escape' && !mobile) {
      e.preventDefault()
      close()
      return
    }
    if (!e.key.startsWith('Arrow')) return
    const cols = getComputedStyle(e.currentTarget).gridTemplateColumns.split(' ').filter(Boolean).length
    const step =
      e.key === 'ArrowRight' ? 1
      : e.key === 'ArrowLeft' ? -1
      : e.key === 'ArrowDown' ? Math.max(1, cols)
      : -Math.max(1, cols)
    e.preventDefault()
    const from = cellRefs.current.findIndex((el) => el === document.activeElement)
    const i = from < 0 ? ITEM_ICON_KEYS.indexOf(current) : from
    const n = ITEM_ICON_KEYS.length
    cellRefs.current[(i + step + n) % n]?.focus()
  }

  const TriggerIcon = ITEM_ICONS[current]

  const grid = (
    <div role="listbox" aria-label="Choose an icon" className="icon-pick__grid" onKeyDown={onGridKey}>
      {CELLS.map(({ key, Icon, label }, i) => (
        <button
          key={key}
          type="button"
          role="option"
          aria-selected={key === current}
          aria-label={label}
          title={label}
          tabIndex={key === current ? 0 : -1}
          ref={(el) => {
            cellRefs.current[i] = el
          }}
          className="icon-pick__cell"
          onClick={() => pick(key)}
        >
          <Icon width={22} height={22} />
          {mobile && <span className="icon-pick__cell-label">{label}</span>}
        </button>
      ))}
    </div>
  )

  return (
    <div className="icon-pick" ref={wrapRef}>
      <button
        type="button"
        ref={triggerRef}
        className="icon-pick__trigger"
        style={{ width: size, height: size }}
        aria-haspopup={mobile ? 'dialog' : 'listbox'}
        aria-expanded={open}
        // No aria-controls: for a button+listbox popup it's optional, and pairing
        // it with aria-haspopup is the one thing axe can't resolve (an "incomplete"
        // on every audit). aria-expanded + focus management carry the relationship.
        aria-label={`Item icon: ${ITEM_ICON_LABELS[current]}`}
        // aria-disabled, not disabled: the row goes busy in the same commit as a
        // pick closes the picker, and a disabled trigger couldn't take focus back.
        aria-disabled={disabled || undefined}
        onClick={() => {
          if (disabled) return
          if (open) close()
          else setOpen(true)
        }}
      >
        <TriggerIcon width={22} height={22} />
      </button>

      {!mobile && open && <div className="icon-pick__pop">{grid}</div>}

      {sheetPresent && (
        // The scrim is a child (not ::backdrop, which stays transparent) so the
        // spring can fade it with the sheet's position. A leaving dialog is
        // inert and lets taps through (CSS, on data-state), so the page is
        // usable again the moment the host lets go.
        <dialog
          ref={dialogRef}
          className="icon-pick__dialog"
          aria-labelledby={titleId}
          data-state={open ? 'open' : 'closing'}
          inert={!open || undefined}
          onCancel={onCancel}
          onClose={onDialogClose}
        >
          <div className="icon-pick__scrim" ref={scrimRef} onClick={() => close()} />
          {/* A listbox may only contain options, so the sheet's header lives in
              this wrapper and the listbox is the inner grid. */}
          <div ref={sheetRef} className="icon-pick__pop icon-pick__pop--sheet">
            <div
              className="icon-pick__drag"
              onPointerDown={onDragStart}
              onPointerMove={onDragMove}
              onPointerUp={onDragEnd}
              onPointerCancel={onDragEnd}
            >
              <span className="icon-pick__grabber" aria-hidden />
              <div className="icon-pick__sheet-head">
                <span className="icon-pick__sheet-title" id={titleId}>
                  Choose an icon
                </span>
                <span className="icon-pick__sheet-cur">{ITEM_ICON_LABELS[current]}</span>
                {/* VoiceOver has no reliable "close" gesture for a web dialog. */}
                <button type="button" className="link-btn icon-pick__done" onClick={() => close()}>
                  Done
                </button>
              </div>
            </div>
            {grid}
          </div>
        </dialog>
      )}
    </div>
  )
}
