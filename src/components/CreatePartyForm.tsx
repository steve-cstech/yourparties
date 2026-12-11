'use client'

import Link from 'next/link'
import { hostSource } from '@/lib/host-source'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useFormStatus } from 'react-dom'
import { createParty } from '@/actions/create-party'
import { parseDateOptions } from '@/lib/date-vote'
import { STASH_KEY, buildStash, parseStash, serialiseStash, type CreateFormStash } from '@/lib/create-form-stash'
import { MAX_DATE_OPTIONS, MIN_DATE_OPTIONS } from '@/lib/limits'
import { LiveError } from './LiveError'
import { TimeZoneField } from './TimeZoneField'
import { TEMPLATE_ORDER, TEMPLATE_LABELS } from '@/lib/templates'
import { TurnstileWidget } from './TurnstileWidget'
import { TEMPLATE_ICONS } from './icons'
import type { PartyDefaults } from '@/lib/types'
import type { StartingList } from '@/lib/parties'

function SubmitButton() {
  const { pending } = useFormStatus()
  return (
    <button className="btn btn-primary btn-block" type="submit" disabled={pending}>
      {pending && <span className="spinner" aria-hidden />}
      {pending ? 'Creating…' : 'Create my party'}
    </button>
  )
}

// Progressive-enhancement form: action runs server-side (createParty), sets the
// host cookie + stamps attribution, then redirects to the success screen.
// `captchaSiteKey` is only set when the server decided this IP needs a CAPTCHA.
export function CreatePartyForm({
  from,
  via,
  defaults,
  passOn = false,
  startingList = null,
  captchaSiteKey,
  cameFrom,
  error,
}: {
  from?: string
  via?: 'host_again' | 'pass_on'
  defaults?: PartyDefaults
  // "Your turn next": a guest picking up a party its host passed on (createPrefill
  // decided it looks honoured). Adds the new host's name and the tick box; whether
  // the old page really links here is the server's call, so nothing here promises it.
  passOn?: boolean
  // Arriving from a party that has a bring list: the new party starts with that
  // list (while it keeps the kind), so the twelve starter tiles fold away behind
  // one row naming it, and the Create button comes up the page.
  startingList?: StartingList | null
  captchaSiteKey?: string | null
  // Where the host came from (host-source.ts), from the URL's ?ref=. Without one the
  // form works it out itself, for a visitor who landed straight on /create.
  cameFrom?: string | null
  // The URL's ?error= (the server refused the post and sent the host back here). Only
  // its presence matters: it is what lets the host's own typing be put back.
  error?: string | null
}) {
  // When remixing, default the template tile to the origin's (falling back to the
  // first). Title and place come back only for the origin's own
  // host (see /create), and the title alone for a pass-on pickup; a stranger starts
  // those fresh.
  const defaultTemplate = defaults?.template_key ?? TEMPLATE_ORDER[0]
  const StartIcon = TEMPLATE_ICONS[defaultTemplate]

  // The time zone the typed time is in: the browser's own, read after the page has
  // loaded (so the server and first client render agree), and changeable. Without
  // JavaScript the field posts empty and the server reads the time as UK time.
  const [zone, setZone] = useState<string | null>(null)
  const [deviceZone, setDeviceZone] = useState<string | null>(null)
  useEffect(() => {
    try {
      const z = Intl.DateTimeFormat().resolvedOptions().timeZone
      if (z) {
        setDeviceZone(z)
        setZone((cur) => cur ?? z)
      }
    } catch {
      // No Intl zone: stay on the server's default (UK).
    }
  }, [])
  // Read after load too (document.referrer, the URL's utm_source), so the server and
  // first client render agree. Measurement only: nothing is stored on the device.
  const [source, setSource] = useState<string | null>(cameFrom ?? null)
  useEffect(() => {
    if (cameFrom) return
    setSource(hostSource(window.location.search, document.referrer, window.location.host))
  }, [cameFrom])
  const zoneField = zone ? <TimeZoneField zone={zone} onChange={setZone} deviceZone={deviceZone} /> : null

  // "Not sure when? Let guests vote": the one When field becomes two to six date
  // rows, posted as one comma-joined `date_options` field (a form keeps only the
  // last of a repeated key). Checked here with the server's own rules
  // (parseDateOptions), so a bad list gets its specific message before posting;
  // the server checks again and sends a refused list back with ?error=dates.
  const [voting, setVoting] = useState(false)
  const [dates, setDates] = useState<string[]>(() => Array(MIN_DATE_OPTIONS).fill(''))
  const [datesError, setDatesError] = useState<string | null>(null)
  const [datesAttempt, setDatesAttempt] = useState(0)
  // What the host had typed before the server refused it (create-form-stash.ts). It
  // only feeds the fields' default values, so a form reset lands on it too.
  const [restored, setRestored] = useState<CreateFormStash | null>(null)
  const [moreOpen, setMoreOpen] = useState(!!(defaults?.headcount_est || defaults?.vibe))
  const [changeOpen, setChangeOpen] = useState(false)
  // The chosen tile is state (not a default), because a form reset puts back the radio
  // that was checked in the markup, which a restored choice isn't.
  const [template, setTemplate] = useState<string>(defaultTemplate)
  const datesErrorId = useId()
  const datesHintId = useId()
  const rowsRef = useRef<HTMLDivElement>(null)
  // After a row is added or removed, the row to focus (focus never drops to <body>).
  const [focusRow, setFocusRow] = useState<number | null>(null)
  useEffect(() => {
    if (focusRow === null) return
    rowsRef.current?.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')[focusRow]?.focus()
    setFocusRow(null)
  }, [focusRow])

  const setDate = (i: number, v: string) => {
    setDates((cur) => cur.map((d, j) => (j === i ? v : d)))
    if (datesError) setDatesError(null)
  }
  const addDate = () => {
    if (dates.length >= MAX_DATE_OPTIONS) return
    setDates((cur) => [...cur, ''])
    setFocusRow(dates.length)
  }
  const removeDate = (i: number) => {
    if (dates.length <= MIN_DATE_OPTIONS) return
    setDates((cur) => cur.filter((_, j) => j !== i))
    // The next row slides into this one's place; the last row hands focus back up.
    setFocusRow(Math.min(i, dates.length - 2))
    if (datesError) setDatesError(null)
  }
  // Put the host's own typing back after a refusal (?error=), and drop the stash either
  // way, so it never outlives the one return trip. Nothing is stored when JavaScript is
  // off: the no-JS form posts as it always did. A remix's prefill stays underneath:
  // only a typed (stashed) value replaces it.
  useEffect(() => {
    let raw: string | null = null
    try {
      raw = window.sessionStorage.getItem(STASH_KEY)
      window.sessionStorage.removeItem(STASH_KEY)
    } catch {
      return // storage blocked: the form just starts as it did
    }
    if (!error) return
    const s = parseStash(raw, Date.now())
    if (!s) return
    setRestored(s)
    if (s.template_key) setTemplate(s.template_key)
    if (s.time_zone) setZone(s.time_zone)
    if (s.voting && s.dates) {
      setVoting(true)
      setDates([...s.dates, ...Array(Math.max(0, MIN_DATE_OPTIONS - s.dates.length)).fill('')])
    }
    if (s.headcount_est || s.vibe) setMoreOpen(true)
    if (startingList && s.template_key && s.template_key !== defaultTemplate) setChangeOpen(true)
  }, [error, startingList, defaultTemplate])

  const joined = dates.map((d) => d.trim()).filter(Boolean).join(',')

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    if (voting) {
      const parsed = parseDateOptions(joined, zone)
      if (!parsed.ok) {
        e.preventDefault()
        setDatesError(parsed.error)
        setDatesAttempt((n) => n + 1)
        rowsRef.current?.querySelector<HTMLInputElement>('input[type="datetime-local"]')?.focus()
        return
      }
    }
    // The post is going ahead: keep the typed text for the trip back if the server
    // refuses it (the success page clears it). Only the fields create-form-stash.ts
    // names; never the hidden inputs or the Turnstile token.
    try {
      const stash = buildStash(new FormData(e.currentTarget), { voting, dates })
      if (stash) window.sessionStorage.setItem(STASH_KEY, serialiseStash(stash, Date.now()))
    } catch {
      // Storage blocked or full: the post still goes.
    }
  }

  return (
    <form action={createParty} onSubmit={onSubmit} className="card form">
      {from ? <input type="hidden" name="from" value={from} /> : null}
      {via ? <input type="hidden" name="via" value={via} /> : null}
      {source ? <input type="hidden" name="ref" value={source} /> : null}
      {/* Empty (no JavaScript, or no zone from the browser) reads as UK time on the server. */}
      <input type="hidden" name="time_zone" value={zone ?? ''} />

      <label className="label">
        Party name
        <input
          className="input"
          name="title"
          required
          maxLength={120}
          placeholder="Friday night at ours"
          defaultValue={restored?.title ?? defaults?.title}
        />
      </label>

      {!passOn && (
        <>
          {/* Optional: it puts "Hosted by …" on the invitation. The pickup below
              asks for it as required instead. */}
          <label className="label">
            Your name <span className="optional">(optional)</span>
            <input
              className="input"
              name="host_name"
              maxLength={60}
              autoComplete="given-name"
              placeholder="Sam"
              defaultValue={restored?.host_name ?? defaults?.host_name}
              aria-describedby="host-name-hint"
            />
          </label>
          <p className="hint" id="host-name-hint">
            Guests see &ldquo;Hosted by&rdquo; and your name on the invite.
          </p>
        </>
      )}

      {passOn ? (
        <>
          <label className="label">
            Your name
            <input
              className="input"
              name="host_name"
              required
              maxLength={60}
              autoComplete="given-name"
              placeholder="Sam"
              defaultValue={restored?.host_name}
              aria-describedby="pass-on-name-hint"
            />
          </label>
          <p className="hint" id="pass-on-name-hint">
            Guests see who&rsquo;s hosting.
          </p>
          <label className="label label--check">
            <input type="checkbox" name="show_on_previous" value="true" defaultChecked aria-describedby="pass-on-link-hint" />
            Show the last party&rsquo;s guests where the next one is
          </label>
          <p className="hint" id="pass-on-link-hint">
            The last party&rsquo;s page can then link to this one, so its guests can see it,
            including when and where it is. No one is emailed about it. You can switch it off
            later in Settings.
          </p>
        </>
      ) : null}

      {voting ? (
        <fieldset className="datevote-create" aria-describedby={datesHintId}>
          <legend className="label datevote-create__legend">Dates to vote on</legend>
          <p className="hint" id={datesHintId}>
            Offer two to six. Guests tick every date that works, then you pick one.
          </p>
          <div className="datevote-create__rows" ref={rowsRef}>
            {dates.map((d, i) => (
              <div className="datevote-create__row" key={i}>
                <input
                  className="input"
                  type="datetime-local"
                  aria-label={`Date ${i + 1}`}
                  value={d}
                  onChange={(e) => setDate(i, e.target.value)}
                  aria-invalid={datesError ? true : undefined}
                  aria-describedby={datesError ? datesErrorId : undefined}
                />
                {dates.length > MIN_DATE_OPTIONS && (
                  <button
                    type="button"
                    className="link-btn datevote-create__remove"
                    aria-label={`Remove date ${i + 1}`}
                    onClick={() => removeDate(i)}
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>
          {dates.length < MAX_DATE_OPTIONS && (
            <button type="button" className="link-btn datevote-create__add" onClick={addDate}>
              + Add another date
            </button>
          )}
          <LiveError error={datesError} id={datesErrorId} announceKey={datesAttempt} />
          {zoneField}
          <input type="hidden" name="date_options" value={joined} />
        </fieldset>
      ) : (
        <>
          <label className="label">
            When <span className="optional">(optional)</span>
            <input className="input" type="datetime-local" name="starts_at" defaultValue={restored?.starts_at} />
          </label>
          {zoneField}
        </>
      )}
      <label className="label label--check">
        <input
          type="checkbox"
          checked={voting}
          onChange={(e) => {
            setVoting(e.target.checked)
            setDatesError(null)
          }}
        />
        Not sure when? Let guests vote
      </label>
      <label className="label">
        Where <span className="optional">(optional)</span>
        <input
          className="input"
          name="location_text"
          maxLength={200}
          placeholder="e.g. Bristol"
          defaultValue={restored?.location_text ?? defaults?.location_text ?? undefined}
        />
      </label>

      {/* Collapsed fields still submit; a remix that carries them opens the panel
          so the prefilled values aren't hidden. */}
      <details className="more-details" open={moreOpen}>
        <summary>Add more details</summary>
        <label className="label">
          Rough headcount <span className="optional">(optional)</span>
          <input
            className="input"
            type="number"
            name="headcount_est"
            min={0}
            placeholder="20"
            defaultValue={restored?.headcount_est ?? defaults?.headcount_est ?? undefined}
          />
        </label>
        <label className="label">
          Vibe <span className="optional">(optional)</span>
          <input
            className="input"
            name="vibe"
            maxLength={200}
            placeholder="Chill, bring the kids"
            defaultValue={restored?.vibe ?? defaults?.vibe ?? undefined}
          />
        </label>
      </details>

      {startingList ? (
        <div className="form-section">
          <p className="label" style={{ margin: 0 }}>
            Bring-list
          </p>
          <div className="start-list">
            <span className="start-list__icon" aria-hidden>
              <StartIcon />
            </span>
            <p className="start-list__text">
              Starting with the list from {startingList.originTitle}
              <span className="start-list__names">
                {startingList.names.join(', ')}
                {startingList.more > 0 ? ` and ${startingList.more} more` : ''}
              </span>
            </p>
          </div>
          {/* Closed, the radios still submit the origin's kind (which keeps its list). */}
          <details className="more-details start-list__change" open={changeOpen}>
            <summary>Pick a different starter instead</summary>
            <fieldset aria-describedby="starter-list-hint" style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <legend className="label" style={{ margin: 0, padding: 0 }}>
                Start with a bring-list
              </legend>
              <p className="hint" id="starter-list-hint" style={{ marginTop: 2 }}>
                A different kind starts from our suggestions instead of that list.
              </p>
              <div className="tile-group">
                {TEMPLATE_ORDER.map((k) => {
                  const Icon = TEMPLATE_ICONS[k]
                  return (
                    <label key={k} className="tile">
                      <input type="radio" name="template_key" value={k} checked={k === template} onChange={() => setTemplate(k)} />
                      <span className="tile__face">
                        <Icon aria-hidden />
                        <span className="tile__label">{TEMPLATE_LABELS[k]}</span>
                      </span>
                    </label>
                  )
                })}
              </div>
            </fieldset>
          </details>
        </div>
      ) : (
        // A real fieldset + legend groups the radios (no ARIA radiogroup needed). It
        // sits inside .form-section so the legend never lands on the section's rule.
        <div className="form-section">
          <fieldset
            aria-describedby="starter-list-hint"
            style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
          >
            <legend className="label" style={{ margin: 0, padding: 0 }}>
              Start with a bring-list
            </legend>
            <p className="hint" id="starter-list-hint" style={{ marginTop: 2 }}>
              We&rsquo;ll suggest a few ideas to get you started. Guests can see and claim them.
            </p>
            <div className="tile-group">
              {TEMPLATE_ORDER.map((k) => {
                const Icon = TEMPLATE_ICONS[k]
                return (
                  <label key={k} className="tile">
                    <input type="radio" name="template_key" value={k} checked={k === template} onChange={() => setTemplate(k)} />
                    <span className="tile__face">
                      <Icon aria-hidden />
                      <span className="tile__label">{TEMPLATE_LABELS[k]}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          </fieldset>
        </div>
      )}

      <div style={{ marginTop: 22 }}>
        {captchaSiteKey ? <TurnstileWidget siteKey={captchaSiteKey} /> : null}
        <SubmitButton />
      </div>
      <p className="hint" style={{ textAlign: 'center', marginTop: 12 }}>
        Free to create. Guests never need an account.
      </p>
      <p className="hint" style={{ textAlign: 'center', marginTop: 4 }}>
        By creating a party you agree to our <Link href="/terms">Terms</Link>.
      </p>
    </form>
  )
}
