import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { AccessibilityInfo, AppState, StyleSheet, Text, View } from 'react-native'
import Animated, { FadeIn, FadeInDown, FadeOut, FadeOutDown, ReduceMotion, useReducedMotion } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  beginCommit,
  emptyQueue,
  isStale,
  settle,
  startRemoval,
  takeTicket,
  undo,
  type UndoEntry,
} from '../../src/lib/undo-queue'
import { haptic } from './haptics'
import { useKeyboardHeight } from './keyboard'
import { Tappable } from './tappable'
import { colors, radius, space, type } from './theme'

// The dashboard's feedback, as on the web (src/components/Toast.tsx and
// use-undoable.ts): a bar pinned above the bottom safe area, so the result of a
// tap shows wherever the host has scrolled. Two slots:
//   status — a confirmation (hides after STATUS_MS), or a removal's "… · Undo"
//   error  — stays until dismissed or replaced; its own slot, so it can never
//            knock an Undo away
//
// Quick removals (an RSVP, a claim, a song, an item, an update) are delayed-commit
// over the shared src/lib/undo-queue.ts: the rows hide at once and the delete is
// sent only when the Undo has gone — its time is up, the bar was dismissed or
// replaced by a NEWER action's message, another removal started, the app went to
// the background, the dashboard closed, or a caller awaited flush(). A delete that
// never reaches the server deletes nothing: the row is back on the next load.
// Rows come back on screen only when the delete fails.

export interface ToastMsg {
  text: string
  action?: { label: string; onAction: () => void }
}

export interface Removal {
  // Row keys to hide while the removal is pending or sending: `rsvp:<id>`,
  // `claim:<id>`, `song:<id>`, `item:<id>`, `ann:<id>`.
  hide: string[]
  // The bar's text, e.g. "RSVP removed".
  label: string
  // Sends the delete (at most once); resolves to an error message, or null.
  commit: () => Promise<string | null>
}

const STATUS_MS = 4000
const UNDO_MS = 6000
const OFFLINE = 'That didn’t go through. Check your connection and try again.'

interface Feedback {
  // Every action starts here: it clears the last feedback and takes a ticket.
  begin: () => number
  // A confirmation, dropped if a removal started after the action is still
  // waiting on its Undo (it would only knock the Undo away).
  say: (text: string, ticket: number) => void
  fail: (text: string) => void
  remove: (r: Removal) => void
  flush: () => Promise<void>
  hidden: ReadonlySet<string>
}

const FeedbackContext = createContext<Feedback | null>(null)

export function useFeedback(): Feedback {
  const value = useContext(FeedbackContext)
  if (!value) throw new Error('useFeedback outside FeedbackProvider')
  return value
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [status, setStatusState] = useState<ToastMsg | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const queue = useRef(emptyQueue<Removal>())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inflight = useRef(new Set<Promise<void>>())
  // The Undo bar this provider put up, to tell it apart from any later message.
  const ownToast = useRef<ToastMsg | null>(null)
  const live = useRef(true)

  const changeHidden = useCallback((keys: string[], on: boolean) => {
    if (!live.current) return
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
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }

  const send = useCallback(
    (entry: UndoEntry<Removal>) => {
      const p = entry.payload
        .commit()
        .catch(() => OFFLINE)
        .then((err) => {
          queue.current = settle(queue.current, entry.id)
          if (err) {
            changeHidden(entry.payload.hide, false)
            if (live.current) setError(err)
          }
        })
      inflight.current.add(p)
      void p.finally(() => inflight.current.delete(p))
      return p
    },
    [changeHidden],
  )

  // Send the current removal if it is still waiting on its Undo.
  const fire = useCallback(() => {
    const cur = queue.current.current
    if (cur?.state !== 'pending') return
    const { queue: q, entry } = beginCommit(queue.current, cur.id)
    queue.current = q
    if (!entry) return
    stopTimer()
    ownToast.current = null
    void send(entry)
  }, [send])

  // Every change to the status slot goes through here: anything that takes the
  // Undo bar off the screen sends its delete (no Undo on screen, no undo).
  const setStatus = useCallback(
    (m: ToastMsg | null) => {
      if (ownToast.current && m !== ownToast.current) fire()
      if (live.current) setStatusState(m)
    },
    [fire],
  )

  const begin = useCallback(() => {
    setStatus(null)
    setError(null)
    const t = takeTicket(queue.current)
    queue.current = t.queue
    return t.ticket
  }, [setStatus])

  const say = useCallback(
    (text: string, ticket: number) => {
      if (!isStale(queue.current, ticket)) setStatus({ text })
    },
    [setStatus],
  )

  const fail = useCallback((text: string) => setError(text), [])

  const remove = useCallback(
    (r: Removal) => {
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
            const { queue: after, undone } = undo(queue.current, id)
            if (!undone) return
            queue.current = after
            stopTimer()
            changeHidden(r.hide, false)
            ownToast.current = null
            haptic.light()
            setStatusState(null)
          },
        },
      }
      // The previous removal (if any) was already handed to send() above; forget
      // its bar first, or putting this one up would send THIS removal at once.
      ownToast.current = null
      setStatus(toast)
      ownToast.current = toast
      stopTimer()
      timer.current = setTimeout(() => {
        fire()
        setStatusState((cur) => (cur === toast ? null : cur))
      }, UNDO_MS)
    },
    [changeHidden, fire, send, setStatus],
  )

  const flush = useCallback(async () => {
    fire()
    await Promise.all([...inflight.current])
  }, [fire])

  // A plain confirmation leaves on its own; an Undo is timed above.
  useEffect(() => {
    if (!status || status.action) return
    const t = setTimeout(() => setStatusState((cur) => (cur === status ? null : cur)), STATUS_MS)
    return () => clearTimeout(t)
  }, [status])

  // Leaving: the app going to the background (the reliable signal on a phone),
  // or the dashboard closing.
  useEffect(() => {
    live.current = true
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') fire()
    })
    return () => {
      sub.remove()
      live.current = false
      stopTimer()
      fire()
    }
  }, [fire])

  // Spoken as it appears (VoiceOver and TalkBack don't read a view that just
  // appeared on their own).
  useEffect(() => {
    if (status) AccessibilityInfo.announceForAccessibility(status.action ? `${status.text}. Undo available.` : status.text)
  }, [status])
  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(error)
  }, [error])

  const value: Feedback = { begin, say, fail, remove, flush, hidden }
  return (
    <FeedbackContext.Provider value={value}>
      <View style={{ flex: 1 }}>
        {children}
        <ToastStack status={status} error={error} onCloseStatus={() => setStatus(null)} onCloseError={() => setError(null)} />
      </View>
    </FeedbackContext.Provider>
  )
}

function ToastStack({
  status,
  error,
  onCloseStatus,
  onCloseError,
}: {
  status: ToastMsg | null
  error: string | null
  onCloseStatus: () => void
  onCloseError: () => void
}) {
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardHeight()
  // Above an open keyboard (whose height already covers the home indicator), so a
  // confirmation or an Undo is never hidden behind it.
  return (
    <View
      testID="toast-stack"
      pointerEvents="box-none"
      style={[s.stack, { bottom: (keyboard > 0 ? keyboard : insets.bottom) + space.md }]}
    >
      {error ? <ToastBar key={`e:${error}`} msg={{ text: error }} isError onClose={onCloseError} /> : null}
      {status ? <ToastBar key={`s:${status.text}`} msg={status} onClose={onCloseStatus} /> : null}
    </View>
  )
}

function ToastBar({ msg, isError, onClose }: { msg: ToastMsg; isError?: boolean; onClose: () => void }) {
  const reduceMotion = useReducedMotion()
  // Rises from the bottom and leaves the way it came; under Reduce Motion it only fades.
  const entering = reduceMotion ? FadeIn.reduceMotion(ReduceMotion.Never) : FadeInDown.duration(220)
  const exiting = reduceMotion ? FadeOut.reduceMotion(ReduceMotion.Never) : FadeOutDown.duration(160)
  return (
    <Animated.View
      entering={entering}
      exiting={exiting}
      testID={isError ? 'toast-error' : 'toast-status'}
      accessibilityLiveRegion={isError ? 'assertive' : 'polite'}
      style={[s.bar, isError && { backgroundColor: colors.pop }]}
    >
      <Text style={s.text}>{msg.text}</Text>
      {msg.action ? (
        <Tappable accessibilityRole="button" accessibilityLabel={msg.action.label} onPress={msg.action.onAction} style={s.action}>
          <Text style={s.actionText}>{msg.action.label}</Text>
        </Tappable>
      ) : null}
      {isError || msg.action ? (
        <Tappable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={onClose} style={s.close}>
          <Text style={s.closeText}>×</Text>
        </Tappable>
      ) : null}
    </Animated.View>
  )
}

const s = StyleSheet.create({
  stack: { position: 'absolute', left: space.lg, right: space.lg, gap: space.sm, alignItems: 'center' },
  bar: {
    width: '100%',
    maxWidth: 420,
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingLeft: space.lg,
    paddingRight: space.xs,
    paddingVertical: space.xs,
    borderRadius: 14,
    backgroundColor: colors.ink,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  text: { flex: 1, color: '#fff', fontSize: type.small, fontWeight: '600', paddingVertical: space.xs },
  action: { minHeight: 44, minWidth: 44, paddingHorizontal: space.md, justifyContent: 'center', borderRadius: radius.sm },
  actionText: { color: colors.accentTint, fontSize: type.small, fontWeight: '800' },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  closeText: { color: 'rgba(255,255,255,0.85)', fontSize: 20 },
})
