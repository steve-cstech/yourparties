'use client'

import { startTransition, useEffect, useId, useOptimistic, useRef, useState, useTransition, type FormEvent } from 'react'
import { setDateVotes } from '@/actions/date-votes'
import { orOffline } from '@/lib/offline'
import { applyDateVoteOpt, type DateVoteGuestView } from '@/lib/date-vote'
import { votesLabel } from '@/lib/date-vote-text'
import { fieldErrorProps } from '@/lib/field-a11y'
import { LiveError } from './LiveError'
import { YourTimeNote } from './YourTimeNote'
import { focusOnMount } from './use-focus-keeper'

// "Find the date": in the invitation card IN PLACE of the reply buttons while the
// party has no date (GuestBoard decides). Each offered date is a toggle button
// (aria-pressed in a group, not radios: a guest ticks every date that works) showing
// the running total, and the voters' names only when the host shows the guest list
// (the server strips them otherwise, so they never reach this payload). Ticks are a
// draft until Save, which sends the whole set; the totals then move at once
// (useOptimistic) and the revalidated page takes over. The name is GuestBoard's
// shared one; its field shows here only for a guest who had none when the page
// loaded, so it never vanishes under their typing.
export function DateVote({
  slug,
  vote,
  name,
  onNameChange,
  onDone,
  nameInputId,
  nameAsk = 0,
}: {
  slug: string
  vote: DateVoteGuestView
  name: string
  onNameChange: (v: string) => void
  // After a saved vote (GuestBoard's peak card rule).
  onDone?: () => void
  // So the bring list can send a guest with no name here (BringList's onNeedName).
  nameInputId?: string
  // Bumped by GuestBoard when a claim is tapped with no name.
  nameAsk?: number
}) {
  const [optVote, addOpt] = useOptimistic(vote, applyDateVoteOpt)
  // The ticks being chosen. They start from what's stored and start again whenever
  // the stored set changes (a save landed, or the host removed a date).
  const stored = vote.myOptionIds.join(',')
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(vote.myOptionIds))
  const [pickedFrom, setPickedFrom] = useState(stored)
  if (pickedFrom !== stored) {
    setPickedFrom(stored)
    setPicked(new Set(vote.myOptionIds))
  }
  const [askName] = useState(() => !name.trim())
  const [nameError, setNameError] = useState(false)
  const [nameAskedBy, setNameAskedBy] = useState<'vote' | 'claim'>('vote')
  const [nameAttempt, setNameAttempt] = useState(0)
  useEffect(() => {
    if (nameAsk === 0) return
    setNameAskedBy('claim')
    setNameError(true)
    setNameAttempt((n) => n + 1)
  }, [nameAsk])
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [saved, setSaved] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const headingId = useId()
  const hintId = useId()
  const nameErrorId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const open = vote.state === 'open'

  const toggle = (id: string, past: boolean) => {
    const on = picked.has(id)
    // A date that has passed can be unticked, not ticked (aria-disabled, so the
    // button keeps focus).
    if (past && !on) return
    setSaved(null)
    setError(null)
    setPicked((cur) => {
      const next = new Set(cur)
      if (on) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (pending) return // aria-disabled, not disabled: Save keeps focus
    const ids = optVote.options.filter((o) => picked.has(o.id)).map((o) => o.id)
    if (ids.length > 0 && !name.trim()) {
      setNameAskedBy('vote')
      setNameError(true)
      setNameAttempt((n) => n + 1)
      inputRef.current?.focus()
      return
    }
    if (ids.length === 0 && vote.myOptionIds.length === 0) {
      setError('Tick the dates that work for you first.')
      setAttempt((n) => n + 1)
      return
    }
    setNameError(false)
    setError(null)
    setSaved(null)
    start(async () => {
      addOpt({ ids, name })
      const fd = new FormData()
      fd.set('slug', slug)
      fd.set('option_ids', ids.join(','))
      if (ids.length) fd.set('guest_name', name)
      const res = await orOffline(setDateVotes(fd))
      // Landing with the revalidated page, not before it.
      startTransition(() => {
        if (!res.ok) {
          setError(res.error)
          setAttempt((n) => n + 1)
          return
        }
        setSaved(ids.length ? 'Saved ✓ Once the host picks a date, you can reply here.' : 'Your dates are cleared ✓')
        if (ids.length) onDone?.()
      })
    })
  }

  return (
    <div className="datevote">
      <h2 className="card__title" id={headingId}>
        When works for you?
      </h2>
      <p className="hint datevote__lead" id={hintId}>
        {open
          ? 'Tick every date you can make. The host picks one, then you can reply.'
          : 'Every date offered has passed. The host will set a new date.'}
      </p>
      {/* One note for the whole list (not one per row): shows only to a viewer whose
          clock differs from the party's, and only once the page has loaded. */}
      {optVote.options[0] && (
        <YourTimeNote
          variant="vote"
          startsAt={optVote.options[0].startsAt}
          timeZone={vote.timeZone}
          className="hint datevote__zone"
        />
      )}
      {/* Whatever the state: in 'closed' the bring list still sends a guest with no
          name here (goToName), so the field must be in the page. */}
      {(askName || nameError) && (
        <>
          <input
            ref={inputRef}
            id={nameInputId}
            className={`input rsvp-name${nameError ? ' rsvp-name--error' : ''}`}
            type="text"
            placeholder="Your name"
            aria-label="Your name"
            autoComplete="given-name"
            maxLength={60}
            value={name}
            {...fieldErrorProps(nameError, nameErrorId)}
            onChange={(e) => {
              onNameChange(e.target.value)
              if (nameError) setNameError(false)
            }}
          />
          <LiveError
            error={
              nameError &&
              (nameAskedBy === 'claim'
                ? 'Add your name first — it goes next to what you bring.'
                : 'Add your name first — it goes next to your dates.')
            }
            id={nameErrorId}
            className="rsvp-name__error"
            announceKey={nameAttempt}
          />
        </>
      )}
      {open ? (
        <form onSubmit={save} noValidate>
          <div className="datevote__opts" role="group" aria-labelledby={headingId} aria-describedby={hintId}>
            {optVote.options.map((o) => {
              const on = picked.has(o.id)
              return (
                <button
                  key={o.id}
                  type="button"
                  className={`datevote__opt${on ? ' datevote__opt--on' : ''}`}
                  aria-pressed={on}
                  aria-disabled={(o.past && !on) || undefined}
                  onClick={() => toggle(o.id, o.past)}
                >
                  <span className="datevote__when">
                    {o.whenLabel}
                    {o.past && <span className="datevote__past"> · passed</span>}
                  </span>
                  <span className="datevote__count">{votesLabel(o.count)}</span>
                  {o.voters.length > 0 && <span className="datevote__names">{o.voters.join(', ')}</span>}
                </button>
              )
            })}
          </div>
          <button type="submit" className="btn btn-primary datevote__save" aria-disabled={pending || undefined}>
            Save my dates
          </button>
        </form>
      ) : (
        <ul className="datevote__opts datevote__opts--closed">
          {optVote.options.map((o) => (
            <li key={o.id} className="datevote__row">
              <span className="datevote__when">{o.whenLabel}</span>
              <span className="datevote__count">{votesLabel(o.count)}</span>
              {o.voters.length > 0 && <span className="datevote__names">{o.voters.join(', ')}</span>}
            </li>
          ))}
        </ul>
      )}
      {!open && <ClearMyDates slug={slug} vote={vote} />}
      <LiveError error={error} announceKey={attempt} />
      <div aria-live="polite">{saved && <p className="ok">{saved}</p>}</div>
    </div>
  )
}

// Taking your name off the dates once you can no longer tick them (every date passed,
// or the host picked one): the privacy page promises a guest can untick at any time,
// and the server accepts an empty set in every state. Renders nothing for a guest
// with no ticks. The button goes once the dates are cleared, so the confirmation
// takes focus (it replaces the control the guest just used).
export function ClearMyDates({ slug, vote }: { slug: string; vote: DateVoteGuestView }) {
  const [cleared, setCleared] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [pending, start] = useTransition()
  if (cleared) {
    return (
      <p className="ok datevote__cleared" tabIndex={-1} ref={focusOnMount}>
        Your dates are cleared ✓
      </p>
    )
  }
  if (vote.myOptionIds.length === 0) return null
  const clear = () => {
    if (pending) return // aria-disabled, not disabled: the button keeps focus
    setError(null)
    start(async () => {
      const fd = new FormData()
      fd.set('slug', slug)
      fd.set('option_ids', '')
      const res = await orOffline(setDateVotes(fd))
      startTransition(() => {
        if (res.ok) setCleared(true)
        else {
          setError(res.error)
          setAttempt((n) => n + 1)
        }
      })
    })
  }
  return (
    <div className="datevote__clear">
      <button type="button" className="link-btn" aria-disabled={pending || undefined} onClick={clear}>
        Clear my dates
      </button>
      <LiveError error={error} announceKey={attempt} />
    </div>
  )
}
