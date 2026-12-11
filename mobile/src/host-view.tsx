import { useCallback, useEffect, useRef, useState } from 'react'
import type { HostView } from '../../src/lib/app-api-types'
import { api, ApiError, describeError, NOT_RECOGNISED, type Capability, type HostFields, type HostOpPath } from './api'
import { withCapability } from './capability'
import { useFeedback } from './feedback'
import { haptic } from './haptics'
import { isPartySlug } from './links'

// The dashboard's one data hook: load the HostView, run a host op and reload. Every
// call goes through withCapability, so an expired bearer next to a held link retries
// with the link; a session-only expiry signs out locally (the api's session hook does
// that, for the session the call sent) and asks the host to sign in again.
//
// `slug` comes from the screen's address, which any link opening the app can set
// (even to an array, by repeating it). One that isn't a party slug is `invalid`:
// nothing is loaded or sent, and the screen shows UnknownLink.
export function useHostView(slug: string) {
  const invalid = !isPartySlug(slug)
  const [view, setView] = useState<HostView | null>(null)
  const [cap, setCap] = useState<Capability | null>(null)
  const [error, setError] = useState<string | null>(null)
  // What a successful op asked to tell the host; cleared when the next op starts.
  const [notice, setNotice] = useState<string | null>(null)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])

  // Reloads can overlap (a foreground refresh during an op's own reload): only the
  // newest one's answer lands. `quiet` is for a refresh the host didn't ask for
  // (coming back to the app): its failure keeps a view already on screen silently.
  const latestReload = useRef(0)
  const shown = useRef(false)
  const reload = useCallback(
    async (opts: { quiet?: boolean } = {}) => {
      if (invalid) return
      const n = ++latestReload.current
      let used: Capability = {}
      try {
        const v = await withCapability(slug, (c) => {
          used = c
          return api.hostView(slug, c)
        })
        if (!live.current || n !== latestReload.current) return
        shown.current = true
        setCap(used)
        setView(v)
        setError(null)
      } catch (err) {
        if (!live.current || n !== latestReload.current) return
        if (opts.quiet && shown.current) return
        setError(describeError(err))
      }
    },
    [slug, invalid],
  )

  useEffect(() => {
    void reload()
  }, [reload])

  const run = useCallback(
    // `onNotice` tells the caller the server sent its own message (shown by the
    // dashboard), so it doesn't cover it with a plain "Saved ✓".
    async (op: HostOpPath, fields: HostFields, onNotice?: () => void): Promise<string | null> => {
      if (invalid) return NOT_RECOGNISED
      setNotice(null)
      try {
        const res = await withCapability(slug, (c) => api.hostOp(slug, op, fields, c))
        if (live.current && res?.notice) {
          setNotice(res.notice)
          onNotice?.()
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 400) return err.message
        return describeError(err)
      }
      await reload()
      return null
    },
    [slug, invalid, reload],
  )

  return { view, cap, error, notice, reload, run, invalid }
}

type HostRun = ReturnType<typeof useHostView>['run']
export interface PanelProps {
  view: HostView
  run: HostRun
  reload: (opts?: { quiet?: boolean }) => Promise<void>
  cap: Capability
  // A successful op's message for the host, shown by the dashboard (null when none).
  notice: string | null
  // Switch the dashboard to its Settings tab (where a party is saved to the account).
  goToSettings?: () => void
  slug: string
}

// Writes in flight, by key. A second tap on the SAME key while it is in flight is
// ignored (a ref, so two taps in one frame can't both pass); every other key stays
// live, so one slow write (a cover upload) never freezes unrelated controls.
// Keys are coarse on purpose, as on the web: one guest's row, one item, one card.
export function useGuard<K extends string>() {
  const [busy, setBusy] = useState<ReadonlySet<K>>(() => new Set())
  const inFlight = useRef(new Set<K>())
  const guard = useCallback(async <T,>(key: K, fn: () => Promise<T>): Promise<T | undefined> => {
    if (inFlight.current.has(key)) return undefined
    inFlight.current.add(key)
    setBusy(new Set(inFlight.current))
    try {
      return await fn()
    } finally {
      inFlight.current.delete(key)
      setBusy(new Set(inFlight.current))
    }
  }, [])
  const isBusy = useCallback((key: K) => busy.has(key), [busy])
  return { isBusy, guard }
}

// A panel's keyed host ops, reporting to the dashboard's feedback bar: an error
// there, and `okMsg` (with a success haptic) when given, unless the server sent its
// own notice. `op` resolves to run's
// message (null on success), or undefined when that key was already in flight.
export function useOps(run: HostRun) {
  const { isBusy, guard } = useGuard<string>()
  const feedback = useFeedback()
  // `first` runs inside the key's guard before the op is sent (the server works the
  // list out again from its tables, so pending removals go first: feedback.flush).
  const op = useCallback(
    (key: string, path: HostOpPath, fields: HostFields, okMsg?: string, first?: () => Promise<void>) =>
      guard(key, async () => {
        const ticket = feedback.begin()
        if (first) await first()
        let noticed = false
        const msg = await run(path, fields, () => {
          noticed = true
        })
        if (msg) feedback.fail(msg)
        else if (okMsg) {
          haptic.success()
          // The server's notice ("Emailed 12 of 14 guests") says more than okMsg.
          if (!noticed) feedback.say(okMsg, ticket)
        }
        return msg
      }),
    [guard, run, feedback],
  )
  // A quick removal: the row hides at once and the delete is sent once its Undo
  // has gone (feedback.tsx).
  const removal = useCallback(
    (hide: string, label: string, path: HostOpPath, fields: HostFields) =>
      feedback.remove({ hide: [hide], label, commit: () => run(path, fields) }),
    [feedback, run],
  )
  return { isBusy, op, removal, feedback }
}

// What the host has asked for, shown before the server has it. It holds until the
// caller calls `reset()`: when its LAST pending write has landed (the server now
// has the value), or when a write failed (the server's value shows again). Not on
// a reload: one carrying an earlier tap's value would make quick taps flicker.
export function useOptimistic<T>(server: T) {
  const [mine, setMine] = useState<{ v: T } | null>(null)
  const set = useCallback((v: T) => setMine({ v }), [])
  const reset = useCallback(() => setMine(null), [])
  return [mine ? mine.v : server, set, reset] as const
}

// The view with rows waiting on an Undo taken out (feedback.tsx's `hidden` keys),
// so the stats, the roster and the still-needed list all agree while it waits.
// The two cards are worked out by the server (the app can't bundle the rules), so:
// - the enough card drops a hidden item's change (it is sent before the card's
//   answer, and the server works the list out again), and goes altogether while a
//   reply (its headcount) or a claim (its claimed floor) waits on its Undo;
// - the food needs card goes while a reply (its ticks and names) waits, and a need
//   is no longer "on the list" once no item still showing covers it (the server's
//   rule).
// A card the server didn't send (an older server) stays absent. The cards come back
// from the server once the removal has been sent.
export function hideRemoved(view: HostView, hidden: ReadonlySet<string>): HostView {
  if (hidden.size === 0) return view
  const keys = [...hidden]
  const replyHidden = keys.some((k) => k.startsWith('rsvp:'))
  const claimHidden = keys.some((k) => k.startsWith('claim:'))
  const shown = view.items.filter((it) => !hidden.has(`item:${it.id}`))
  const changes = view.enough?.changes.filter((c) => !hidden.has(`item:${c.itemId}`))
  return {
    ...view,
    ...(view.enough
      ? {
          enough:
            !replyHidden && !claimHidden && changes && changes.length > 0 ? { ...view.enough, changes } : null,
        }
      : {}),
    ...(view.foodNeeds
      ? {
          foodNeeds: replyHidden
            ? null
            : {
                ...view.foodNeeds,
                needs: view.foodNeeds.needs.map((n) =>
                  n.covered && !shown.some((it) => it.covers === n.key) ? { ...n, covered: false } : n,
                ),
              },
        }
      : {}),
    rsvps: view.rsvps.filter((r) => !hidden.has(`rsvp:${r.id}`)),
    items: view.items
      .filter((it) => !hidden.has(`item:${it.id}`))
      .map((it) => {
        const gone = it.claims.filter((c) => hidden.has(`claim:${c.id}`))
        if (gone.length === 0) return it
        return {
          ...it,
          claims: it.claims.filter((c) => !hidden.has(`claim:${c.id}`)),
          remaining: it.remaining + gone.reduce((n, c) => n + c.qty, 0),
        }
      }),
    songs: view.songs.filter((x) => !hidden.has(`song:${x.id}`)),
    announcements: view.announcements.filter((a) => !hidden.has(`ann:${a.id}`)),
  }
}
