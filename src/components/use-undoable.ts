'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { beginCommit, emptyQueue, isStale, settle, startRemoval, takeTicket, undo, type UndoEntry } from '@/lib/undo-queue'
import { OFFLINE } from '@/lib/offline'
import type { ActionResult } from '@/lib/types'
import type { ToastMsg } from './Toast'

// Delayed-commit removals for the host dashboard (the slot rules live in
// src/lib/undo-queue.ts). A removal hides its rows at once and shows
// "… removed · Undo"; the delete is only sent when:
//   - UNDO_MS pass (the clock stops while the toast is hovered or focused),
//   - the toast goes away for any other reason (dismissed, or replaced by a
//     NEWER action's feedback) — no Undo on screen means no undo. Feedback from
//     an action begun before the removal is dropped instead (`isStale`), and
//     errors go to their own slot, so neither can knock the Undo away,
//   - another removal starts (one slot),
//   - the tab is hidden or the page unloads, or the dashboard unmounts
//     (client navigation fires no pagehide),
//   - or a caller awaits flush() (before deleting the party or leaving for Spotify).
// A delete that never reaches the server (a reload, or a tab closed, within the
// Undo window can abort it) deletes nothing: the row is back on the next load,
// and the host has to remove it again. Rows are never un-hidden on success — the
// revalidated props no longer carry them — only on failure, with the error in
// the toast, and then only the rows the failure left in place (`restore`).

export interface Removal {
  // Keys of the rows to hide while the removal is pending or sending
  // (`rsvp:<id>`, `claim:<id>`, `item:<id>`).
  hide: string[]
  // The toast's text, e.g. "RSVP removed".
  label: string
  // Sends the delete. Called at most once. A removal sent as several deletes
  // that fails part-way names the rows still in place in `restore`; without it,
  // a failure brings back every row in `hide`.
  commit: () => Promise<ActionResult & { restore?: string[] }>
  // After an Undo: put focus back on the restored row.
  onUndo?: () => void
}

const UNDO_MS = 6000
// After the toast is released, at least this long is left to reach Undo again.
const MIN_AFTER_HOLD_MS = 1500

export function useUndoableRemovals({
  msg,
  setMsg,
  setError,
}: {
  msg: ToastMsg | null
  setMsg: (m: ToastMsg | null) => void
  setError: (text: string) => void
}) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const queue = useRef(emptyQueue<Removal>())
  const timer = useRef<{ handle: ReturnType<typeof setTimeout> | null; deadline: number; left: number }>({
    handle: null,
    deadline: 0,
    left: UNDO_MS,
  })
  const inflight = useRef(new Set<Promise<void>>())
  // The Undo toast this hook put up, to tell it apart from any later message.
  const ownToast = useRef<ToastMsg | null>(null)
  const latestMsg = useRef(msg)
  latestMsg.current = msg
  const say = useRef(setMsg)
  say.current = setMsg
  const sayError = useRef(setError)
  sayError.current = setError

  const changeHidden = useCallback((keys: string[], on: boolean) => {
    setHidden((cur) => {
      const next = new Set(cur)
      for (const k of keys) {
        if (on) next.add(k)
        else next.delete(k)
      }
      return next
    })
  }, [])

  const stopTimer = () => {
    if (timer.current.handle) clearTimeout(timer.current.handle)
    timer.current.handle = null
  }

  // Send one removal's delete; on failure, bring its rows back and say why.
  const send = useCallback(
    (entry: UndoEntry<Removal>) => {
      const p = entry.payload
        .commit()
        .catch((): ActionResult & { restore?: string[] } => ({ ok: false, error: OFFLINE }))
        .then((res) => {
          queue.current = settle(queue.current, entry.id)
          if (!res.ok) {
            changeHidden(res.restore ?? entry.payload.hide, false)
            sayError.current(res.error)
          }
        })
      inflight.current.add(p)
      void p.finally(() => inflight.current.delete(p))
      return p
    },
    [changeHidden],
  )

  // Move the current removal (if it is still pending) to sending.
  const fire = useCallback(
    (id: number) => {
      const { queue: q, entry } = beginCommit(queue.current, id)
      queue.current = q
      if (!entry) return
      stopTimer()
      if (ownToast.current && latestMsg.current === ownToast.current) say.current(null)
      ownToast.current = null
      void send(entry)
    },
    [send],
  )

  const arm = useCallback(
    (id: number, ms: number) => {
      stopTimer()
      timer.current = { handle: setTimeout(() => fire(id), ms), deadline: Date.now() + ms, left: ms }
    },
    [fire],
  )

  const remove = (r: Removal) => {
    const { queue: q, toCommit } = startRemoval(queue.current, r)
    queue.current = q
    if (toCommit) void send(toCommit)
    changeHidden(r.hide, true)
    const id = q.current!.id
    const toast: ToastMsg = {
      text: r.label,
      action: {
        label: 'Undo',
        onAction: () => {
          const pending = queue.current.current
          const { queue: after, undone } = undo(queue.current, id)
          if (!undone || !pending) return
          queue.current = after
          stopTimer()
          changeHidden(pending.payload.hide, false)
          ownToast.current = null
          say.current(null)
          pending.payload.onUndo?.()
        },
      },
    }
    ownToast.current = toast
    setMsg(toast)
    arm(id, UNDO_MS)
  }

  // Hover or focus on the toast stops the clock; letting go restarts it with
  // what was left (never less than MIN_AFTER_HOLD_MS).
  const onHoldChange = useCallback(
    (held: boolean) => {
      const cur = queue.current.current
      if (!cur || cur.state !== 'pending') return
      if (held) {
        if (!timer.current.handle) return
        const left = Math.max(0, timer.current.deadline - Date.now())
        stopTimer()
        timer.current.left = left
      } else if (!timer.current.handle) {
        arm(cur.id, Math.max(timer.current.left, MIN_AFTER_HOLD_MS))
      }
    },
    [arm],
  )

  const flush = useCallback(async () => {
    const cur = queue.current.current
    if (cur?.state === 'pending') fire(cur.id)
    await Promise.all([...inflight.current])
  }, [fire])

  // The Undo toast was dismissed or replaced: there is no Undo left to press.
  useEffect(() => {
    const cur = queue.current.current
    if (ownToast.current && msg !== ownToast.current && cur?.state === 'pending') fire(cur.id)
  }, [msg, fire])

  // Leaving: a hidden tab (the reliable signal on phones), an unloading page,
  // or the dashboard unmounting on a client-side navigation.
  useEffect(() => {
    const sendNow = () => {
      const cur = queue.current.current
      if (cur?.state === 'pending') fire(cur.id)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') sendNow()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', sendNow)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', sendNow)
      sendNow()
    }
  }, [fire])

  // A ticket for an action starting now, and whether its feedback is stale (a
  // removal begun after it is still waiting on its Undo).
  const ticket = () => {
    const t = takeTicket(queue.current)
    queue.current = t.queue
    return t.ticket
  }
  const stale = (t: number) => isStale(queue.current, t)

  return { hidden, remove, flush, onHoldChange, ticket, isStale: stale }
}
