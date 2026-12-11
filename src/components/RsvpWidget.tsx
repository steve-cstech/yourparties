'use client'

import { startTransition, useEffect, useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react'
import { submitRsvp } from '@/actions/rsvp'
import { orOffline } from '@/lib/offline'
import { bringingPhrase } from '@/lib/claims-text'
import { fieldErrorProps } from '@/lib/field-a11y'
import { DIETARY_KEYS, DIETARY_LABELS, DIETARY_NONE, type DietaryKey } from '@/lib/dietary'
import type { EmailStatus, RsvpStatus, RsvpView } from '@/lib/types'
import { LiveError } from './LiveError'
import { Stepper } from './Stepper'
import { useRevealOnShow } from './use-reveal'
import { MOBILE_QUERY, useMediaQuery } from './use-media-query'

const OPTIONS: { value: RsvpStatus; label: string }[] = [
  { value: 'yes', label: 'Going' },
  { value: 'maybe', label: 'Maybe' },
  { value: 'no', label: "Can't go" },
]

const SUMMARY: Record<RsvpStatus, string> = {
  yes: "You're going",
  maybe: "You're a maybe",
  no: "You can't make it",
}

// Extra guests (party_size - 1), capped by the stepper. The stored value stays
// party_size = extra + 1 (the RSVP row's own semantics are unchanged).
const MAX_EXTRA = 20

const NO_DIETARY: DietaryKey[] = []

// Optimistic RSVP upsert. GuestBoard owns the useOptimistic over the RSVP
// list so the Who's-coming tab count moves the moment a pill is tapped.
export function applyRsvpOpt(
  cur: RsvpView[],
  action: { status: RsvpStatus; partySize: number; name: string },
): RsvpView[] {
  const mine = cur.find((r) => r.mine)
  const row: RsvpView = {
    id: mine?.id ?? 'optimistic',
    guest_name: action.name,
    status: action.status,
    party_size: action.partySize,
    mine: true,
  }
  return mine ? cur.map((r) => (r.mine ? row : r)) : [...cur, row]
}

// `myRsvp` is the guest's OPTIMISTIC row (GuestBoard passes its useOptimistic
// copy), so the pills, the summary and the copy all read the reply the guest
// last tapped, and fall back to the server's on a failed save by themselves.
export function RsvpWidget({
  slug,
  myRsvp,
  reminderEmailStatus,
  myDietary = NO_DIETARY,
  name,
  onNameChange,
  onDone,
  onOptimistic,
  myClaims,
  goingCount,
  showGoingCount,
  dayOne,
  nameInputId,
  nameAsk = 0,
  lead = null,
}: {
  // A line above the reply buttons ("You said this works. Are you in?").
  lead?: string | null
  slug: string
  myRsvp: RsvpView | null
  reminderEmailStatus: EmailStatus
  // The viewer's own food needs as stored (only ever their own: other guests' are
  // host-only). Optional so an older page payload still renders.
  myDietary?: DietaryKey[]
  name: string
  onNameChange: (v: string) => void
  onDone: () => void
  onOptimistic: (a: { status: RsvpStatus; partySize: number; name: string }) => void
  // The guest's own claims, so the summary sub-line stays live after claims change.
  myClaims: { item: string; qty: number }[]
  goingCount: number
  // False when the host hid the guest list: GuestBoard then shows the count
  // above the form itself, so the mobile row mustn't repeat it.
  showGoingCount: boolean
  // No RSVPs exist at all yet → "Be the first to reply."
  dayOne: boolean
  // So the bring list can send a guest with no name here (BringList's onNeedName).
  nameInputId?: string
  // Bumped by GuestBoard when a claim is tapped with no name: show (and announce
  // again) the name error here, beside the field the guest was sent to.
  nameAsk?: number
}) {
  const status: RsvpStatus | null = myRsvp?.status ?? null
  const [extra, setExtra] = useState(Math.max(0, (myRsvp?.party_size ?? 1) - 1))
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  // Set when a save carried an address. The action revalidates this page, so the
  // server's reminderEmailStatus is the truth; this only covers the moment before.
  const [sentEmail, setSentEmail] = useState(false)
  const [nameError, setNameError] = useState(false)
  // Save in the email row with nothing typed: say so rather than disable the button.
  const [emailError, setEmailError] = useState(false)
  const nameErrorId = useId()
  const emailErrorId = useId()
  // Bumped on each refused tap or Save, so the same message is announced again.
  // One per message: a shared key would re-mount (and re-announce) the other one too.
  const [nameAttempt, setNameAttempt] = useState(0)
  // Which tap asked for the name: the reply's own buttons or a bring-list claim.
  const [nameAskedBy, setNameAskedBy] = useState<'reply' | 'claim'>('reply')
  useEffect(() => {
    if (nameAsk === 0) return
    setNameAskedBy('claim')
    setNameError(true)
    setNameAttempt((n) => n + 1)
  }, [nameAsk])
  const [emailAttempt, setEmailAttempt] = useState(0)
  const headingId = useId()
  const bringingId = useId()
  const [showEmail, setShowEmail] = useState(false)
  // Food needs: the guest's ticks, sent with their next reply. Starts from what's
  // stored, so re-saving a reply never loses them.
  const [food, setFood] = useState<ReadonlySet<DietaryKey>>(() => new Set(myDietary))
  // When the stored needs change (a reply saved, or a "Can't go" that cleared them
  // on the server), the ticks start again from them, so hidden stale ticks are
  // never resent. Compared by content: every refresh brings a new array.
  const storedFood = myDietary.join(',')
  const [foodFrom, setFoodFrom] = useState(storedFood)
  if (foodFrom !== storedFood) {
    setFoodFrom(storedFood)
    setFood(new Set(myDietary))
  }
  const [showFood, setShowFood] = useState(false)
  const foodId = useId()
  const [mobileReveal, setMobileReveal] = useState(false)
  // A returning guest starts collapsed to the summary row — server-rendered from
  // myRsvp, so the HTML never flashes the full form. Change re-expands it.
  const [expanded, setExpanded] = useState(!myRsvp)
  // Set by Change so expanding focuses the first pill (a fresh visitor must NOT
  // have focus stolen on page load).
  const [focusPills, setFocusPills] = useState(false)
  const [pending, start] = useTransition()
  // Set when a save collapses the form while focus was on a pill (which then
  // unmounts): focus moves to the summary's Change button instead of <body>.
  const [focusChange, setFocusChange] = useState(false)
  // The pills stay live while a save is in flight, so a guest can change their
  // mind mid-save. Only the latest tap's response may touch the form.
  const latest = useRef(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const firstPillRef = useRef<HTMLButtonElement>(null)
  const changeRef = useRef<HTMLButtonElement>(null)
  const isMobile = useMediaQuery(MOBILE_QUERY)
  const hasName = name.trim().length > 0
  const claimsLine = bringingPhrase(myClaims)
  // Only a confirmed address is a reminder; a pending one still needs the
  // guest to click the confirmation email.
  const reminderNote =
    reminderEmailStatus === 'confirmed'
      ? 'reminder set'
      : reminderEmailStatus === 'pending' || sentEmail
        ? 'confirm your reminder email'
        : ''

  // The guest's own stored needs, on their summary row (nobody else ever sees them).
  const foodNote =
    myRsvp?.status !== 'no' && myDietary.length > 0 ? `food needs: ${myDietary.map((k) => DIETARY_LABELS[k].toLowerCase()).join(', ')}` : ''

  useEffect(() => {
    if (expanded && focusPills) {
      firstPillRef.current?.focus()
      setFocusPills(false)
    }
  }, [expanded, focusPills])

  useEffect(() => {
    if (!expanded && focusChange && changeRef.current) {
      changeRef.current.focus()
      setFocusChange(false)
    }
  }, [expanded, focusChange])

  const changeName = (v: string) => {
    onNameChange(v)
    if (nameError) setNameError(false)
  }

  const submit = (s: RsvpStatus) => {
    // The no-name guard runs before ANY state change: the pill never fills and
    // the summary never moves — only the input's ring + error.
    if (!hasName) {
      setNameAskedBy('reply')
      setNameError(true)
      setNameAttempt((n) => n + 1)
      setError(null)
      setSaved(false)
      inputRef.current?.focus()
      return
    }
    setNameError(false)
    setEmailError(false)
    setError(null)
    setSaved(false)
    // Extra guests only mean something on a yes/maybe; a "Can't go" with a
    // leftover stepper value shouldn't store a party of several.
    const partySize = s === 'no' ? 1 : extra + 1
    // Reminders only go to yes/maybe (cron-emails.ts), so a "Can't go" never
    // carries the address even if the email row was left open.
    const reminderEmail = showEmail && s !== 'no' ? email.trim() : ''
    // Food needs ride along as one comma-joined field: the ticks, or 'none' when the
    // guest has unticked everything they had. Nothing ticked and nothing stored sends
    // nothing (the stored value is kept). A "Can't go" is cleared on the server.
    const dietary =
      s === 'no'
        ? ''
        : food.size > 0
          ? DIETARY_KEYS.filter((k) => food.has(k)).join(',')
          : myDietary.length > 0
            ? DIETARY_NONE
            : ''
    const id = ++latest.current
    start(async () => {
      onOptimistic({ status: s, partySize, name: name.trim() })
      const fd = new FormData()
      fd.set('slug', slug)
      fd.set('status', s)
      fd.set('party_size', String(partySize))
      fd.set('guest_name', name)
      if (reminderEmail) fd.set('reminder_email', reminderEmail)
      if (dietary) fd.set('dietary', dietary)
      const res = await orOffline(submitRsvp(fd))
      // Inside a transition, so these land with the revalidated page rather than
      // before it (an urgent collapse would flash the previous reply).
      startTransition(() => {
        if (res.ok && reminderEmail) setSentEmail(true)
        // A later tap owns the form now; on failure the optimistic reply falls
        // back to the server's by itself, so nothing needs restoring here.
        if (id !== latest.current) return
        if (!res.ok) {
          setError(res.error)
          return
        }
        // A "Can't go" cleared the needs on the server; ticks it left here (with
        // nothing stored before, the stored value doesn't change) would otherwise
        // ride along, unseen, on the next yes or maybe.
        if (s === 'no') setFood(new Set())
        setSaved(true)
        setFocusChange(!!rootRef.current?.contains(document.activeElement))
        setExpanded(false)
        onDone()
      })
    })
  }

  // The email row's own submit (Enter or Save): the address for a guest who has
  // already replied. The same submit as a pill tap, with the current reply.
  const saveEmail = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!status || pending) return
    if (!email.trim()) {
      setEmailError(true)
      setEmailAttempt((n) => n + 1)
      return
    }
    setEmailError(false)
    submit(status)
  }

  // The food panel's own submit (Enter or Save): the ticks for a guest who has
  // already replied, sent as a pill tap with the current reply would be.
  const saveFood = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!status || status === 'no' || pending) return
    submit(status)
  }

  const toggleFood = (key: DietaryKey, on: boolean) =>
    setFood((cur) => {
      const next = new Set(cur)
      if (on) next.add(key)
      else next.delete(key)
      return next
    })

  const stepper = <Stepper value={extra} min={0} max={MAX_EXTRA} onChange={setExtra} labelledBy={bringingId} />

  const reminderControl =
    reminderEmailStatus === 'confirmed' ? (
      <span className="rsvp-reminder-on">Reminders on ✓</span>
    ) : (
      <button
        type="button"
        className="link-btn rsvp-reminder"
        aria-expanded={showEmail}
        onClick={() => {
          setShowEmail((v) => !v)
          setEmailError(false)
        }}
      >
        {showEmail ? 'No reminder' : 'Remind me by email'}
      </button>
    )

  const confirmHint = (reminderEmailStatus === 'pending' || sentEmail) && (
    <div className="hint rsvp-confirm">
      Check your inbox to confirm reminders.{' '}
      <details className="rsvp-confirm__more">
        <summary>More</summary>
        We won&rsquo;t email you anything else until you do. Nothing arrived? Check the address,
        and if you&rsquo;ve unsubscribed from YourParties before, email{' '}
        <a href="mailto:privacy@yourparties.com">privacy@yourparties.com</a> to opt back in.
      </details>
    </div>
  )

  const okMessage =
    status === 'yes'
      ? `Saved ✓ See you there, ${name.trim()}. The list ${isMobile ? 'below' : 'on the right'} is yours to claim from.`
      : status === 'maybe'
        ? "Saved ✓ We'll keep a spot. You can still claim something or add a song."
        : "Saved ✓ Thanks for letting us know. You can still add a song for the night."

  // The save's result line and the "bringing anyone?" row appear under the
  // control just tapped, which on a phone can be right above the sticky "make
  // yours" bar: each scrolls itself clear of it (useRevealOnShow).
  const resultRef = useRevealOnShow<HTMLDivElement>(error ?? (saved && status ? okMessage : null))
  const revealRef = useRevealOnShow<HTMLDivElement>(mobileReveal)

  // Toggle buttons in a group named by the heading, not radios: a radiogroup
  // promises arrow-key roving, and each pill is its own submit anyway.
  const pillRow = (
    <div className="seg" role="group" aria-labelledby={headingId}>
      {OPTIONS.map((o, i) => (
        <button
          key={o.value}
          ref={i === 0 ? firstPillRef : undefined}
          type="button"
          aria-pressed={status === o.value}
          className={`seg__opt${status === o.value ? ' seg__opt--on' : ''}`}
          onClick={() => submit(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )

  const emailRow = showEmail && status !== 'no' && reminderEmailStatus !== 'confirmed' && (
    <>
      <form className="rsvp-email" onSubmit={saveEmail} noValidate>
        <input
          className="input"
          type="email"
          inputMode="email"
          name="email"
          autoComplete="email"
          placeholder="you@email.com"
          aria-label="Email for reminders"
          value={email}
          maxLength={200}
          autoFocus
          enterKeyHint="done"
          {...fieldErrorProps(emailError, emailErrorId)}
          onChange={(e) => {
            setEmail(e.target.value)
            if (emailError) setEmailError(false)
          }}
        />
        {/* A pill tap is the only other submit, so a guest who has already
            replied needs a way to send just the address. */}
        {status && (
          <button type="submit" className="btn btn-primary btn-sm" aria-disabled={pending || undefined}>
            Save
          </button>
        )}
      </form>
      <LiveError error={emailError && 'Add your email first.'} id={emailErrorId} announceKey={emailAttempt} />
    </>
  )

  // "Any food needs?": a disclosure under the reply, closed by default. The ticks go
  // with the next reply (a pill tap, or this panel's Save once replied).
  const foodRow = status !== 'no' && (
    <div className="rsvp-food">
      <button
        type="button"
        className="link-btn rsvp-food__toggle"
        aria-expanded={showFood}
        aria-controls={foodId}
        onClick={() => setShowFood((v) => !v)}
      >
        Any food needs?
        {food.size > 0 && <span className="rsvp-food__count"> ({food.size} ticked)</span>}
      </button>
      {showFood && (
        <form id={foodId} className="rsvp-food__panel" onSubmit={saveFood} noValidate>
          <fieldset>
            <legend className="sr-only">Food needs</legend>
            {/* Special-category data (an allergy is health, halal/kosher religious
                belief): the tick is the guest's explicit agreement, and unticking
                (sent as 'none') withdraws it. Pinned by food-needs-client.test.ts. */}
            <p className="hint rsvp-food__note">
              Only the host sees this. Ticking one agrees to share it with the host.{' '}
              Untick to take it back any time.{!status && ' It goes with your reply.'}
            </p>
            <div className="rsvp-food__opts">
              {DIETARY_KEYS.map((k) => (
                <label key={k} className="rsvp-food__opt">
                  <input type="checkbox" checked={food.has(k)} onChange={(e) => toggleFood(k, e.target.checked)} />
                  {DIETARY_LABELS[k]}
                </label>
              ))}
            </div>
          </fieldset>
          {/* A pill tap is the only other submit, so a guest who has already
              replied needs a way to send just their ticks. */}
          {status && (
            <button type="submit" className="btn btn-ghost btn-sm" aria-disabled={pending || undefined}>
              Save
            </button>
          )}
        </form>
      )}
    </div>
  )

  let detail: ReactNode
  if (myRsvp && !expanded) {
    // Returning guest / just saved: the whole region is one summary row.
    detail = (
      <div className="rsvp-summary">
        <span className={`rsvp-summary__dot rsvp-summary__dot--${myRsvp.status}`} aria-hidden />
        <div className="rsvp-summary__main">
          <p className="rsvp-summary__name">
            {SUMMARY[myRsvp.status]}, {myRsvp.guest_name || name.trim() || 'you'}
            {myRsvp.party_size > 1 && <span> +{myRsvp.party_size - 1}</span>}
          </p>
          {(claimsLine || reminderNote || foodNote) && (
            <p className="rsvp-summary__sub">
              {[claimsLine && `Bringing ${claimsLine}`, reminderNote, foodNote].filter(Boolean).join(' · ')}
            </p>
          )}
          {/* Reminders only go to yes/maybe (cron-emails.ts), so a "Can't go"
              isn't offered one it would never receive. */}
          {reminderEmailStatus === 'none' && !sentEmail && myRsvp.status !== 'no' && (
            <button
              type="button"
              className="link-btn rsvp-reminder"
              onClick={() => {
                setShowEmail(true)
                setSaved(false)
                setExpanded(true)
              }}
            >
              Remind me by email
            </button>
          )}
        </div>
        <button
          ref={changeRef}
          type="button"
          className="btn btn-ghost btn-sm rsvp-summary__change"
          aria-expanded={false}
          onClick={() => {
            // The last save's message belongs to the summary, not the reopened form.
            setSaved(false)
            setFocusPills(true)
            setExpanded(true)
          }}
        >
          Change
        </button>
      </div>
    )
  } else {
    detail = (
      <>
        <h2 className="card__title" id={headingId}>
          Can you make it?
        </h2>
        {lead && <p className="rsvp-lead">{lead}</p>}
        {dayOne && !lead && <p className="rsvp-dayone">Be the first to reply.</p>}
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
          onChange={(e) => changeName(e.target.value)}
        />
        <LiveError
          error={
            nameError &&
            (nameAskedBy === 'claim'
              ? 'Add your name first — it goes next to what you bring.'
              : 'Add your name first — it goes next to your reply.')
          }
          id={nameErrorId}
          className="rsvp-name__error"
          announceKey={nameAttempt}
        />
        {pillRow}
        {status !== 'no' &&
          (isMobile ? (
            <div className="rsvp-row rsvp-row--mobile">
              {showGoingCount && goingCount > 0 && (
                <span className="rsvp-row__count">
                  {goingCount} going ·{' '}
                </span>
              )}
              <button
                type="button"
                className="link-btn"
                aria-expanded={mobileReveal}
                onClick={() => setMobileReveal((v) => !v)}
              >
                bringing anyone?
              </button>
              {mobileReveal && (
                <div className="rsvp-row__reveal" ref={revealRef}>
                  <span className="rsvp-row__side">
                    <span className="rsvp-row__label" id={bringingId}>Bringing anyone?</span>
                    {stepper}
                  </span>
                  {reminderControl}
                </div>
              )}
            </div>
          ) : (
            <div className="rsvp-row">
              <span className="rsvp-row__side">
                <span className="rsvp-row__label" id={bringingId}>Bringing anyone?</span>
                {stepper}
              </span>
              <span className="rsvp-row__side">{reminderControl}</span>
            </div>
          ))}
        {emailRow}
        {confirmHint}
        {foodRow}
      </>
    )
  }

  // One live region for both outcomes (not two) — a save that flips from error
  // to ok reads as a single announcement.
  return (
    <div className="rsvp" ref={rootRef}>
      {detail}
      <div aria-live="polite" ref={resultRef}>
        {saved && status && <p className="ok">{okMessage}</p>}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  )
}
