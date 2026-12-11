'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { IconCake, IconGrill, IconHouse, IconTree, ItemIcon } from '@/components/icons'
import type { TemplateKey } from '@/lib/types'
import type { ItemIconKey } from '@/lib/item-icons'

// A click-through walkthrough of the three screens (create → share → the guest
// page). The previews are STATIC MOCK-UPS, not live components: plain divs styled
// as inputs and buttons, all aria-hidden, so keyboard users never tab into decoys.
// Only the step buttons and the two real links are focusable. The drawn primary
// controls aren't dead ends for a pointer, though: "Create my party" is a link to
// /create, and the guest page's reply buttons and "I'll bring this" go to the live
// example (.mock__go); the share screen's options are drawn as tags, not buttons,
// so a tap on the thing that looks like a button goes somewhere real, and a thumb
// resting anywhere else on the picture does nothing. They are tabIndex -1 inside
// the aria-hidden picture: keyboard and screen-reader users have the same
// destinations as real links nearby. Because the visuals
// are hidden from assistive tech, each step also has a one-line description in a
// polite live region, so changing step is perceivable without sight.

const STEPS = [
  {
    title: 'Create the page',
    body: 'Name it, pick a date, start the bring-list from a template.',
    path: '/create',
    describe: 'Preview of the create form: party name, when, where, and a template to start the bring-list from.',
  },
  {
    title: 'Share one link',
    body: 'Paste it into the group chat. Guests open it in the browser — no app, no account.',
    path: '/created',
    describe: 'Preview of the share screen: the one guest link, with copy, WhatsApp, Messages and More options.',
  },
  {
    title: 'Everyone pitches in',
    body: 'Guests RSVP, claim what to bring and add songs. You watch it come together.',
    path: null, // the guest link itself
    describe: 'Preview of the guest page: an RSVP form and a bring-list where guests claim items.',
  },
] as const

const TILES: { key: TemplateKey; label: string; Icon: typeof IconGrill }[] = [
  { key: 'bbq', label: 'BBQ', Icon: IconGrill },
  { key: 'birthday', label: 'Birthday', Icon: IconCake },
  { key: 'house_party', label: 'House party', Icon: IconHouse },
  { key: 'christmas_do', label: 'Christmas do', Icon: IconTree },
]

// The guest replying in the step-3 picture. One of the example's seeded guests, so
// the row they claim there is the one they hold on the live example.
const GUEST = 'Priya'

// A guest link as it really looks (the address is random, not the party's name),
// for when no live example is configured to borrow one from.
const SAMPLE_PATH = '/p/k7m2xq9dzt'

export function HowItWorks({
  exampleHref,
  partyTitle,
  partyWhen,
  partyWhere,
  templateKey,
  cover,
  items,
  going,
  songs,
}: {
  // Live-example party, or null when none is configured — then the "open a real
  // party" links are omitted rather than pointed at something that isn't one.
  exampleHref: string | null
  // The live example's title (the hero's hand shows it on a card behind the front one).
  partyTitle: string
  // The mock-ups' date and place, formatted on the server (see walkthroughWhen in
  // page.tsx), so they match the live example while it is upcoming.
  partyWhen: string
  partyWhere: string
  // The example's occasion: the create picture's selected tile.
  templateKey: TemplateKey
  // The invitation's cover band and calendar tile (InviteMedia), built on the server
  // so the guest-page picture opens the way the hero's card and the real page do.
  cover: ReactNode
  // The example's bring list, replies and playlist, as its page shows them.
  // `claims` says who is bringing each: the row Priya has claimed is drawn as hers.
  items: { name: string; icon?: ItemIconKey | null; left: number; claims?: { name: string; qty: number }[] }[]
  going: number
  songs: number
}) {
  // Opens on step 1, so the tour reads in order: create, share, then the guest page.
  const [step, setStep] = useState(0)
  // On a phone the picture follows the steps, so a tapped step's new screen can
  // land below the fold (step 3's bring list started 160px under it). After a tap,
  // unless the picture already starts in the top quarter of the screen, the tapped step
  // scrolls to the top with its picture right under it; instantly for anyone who
  // asked for reduced motion. Desktop shows step and picture side by side: no-op.
  const frameRef = useRef<HTMLDivElement>(null)
  const [revealFrom, setRevealFrom] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!revealFrom) return
    setRevealFrom(null)
    const frame = frameRef.current
    if (!frame || !window.matchMedia('(max-width: 860px)').matches) return
    if (frame.getBoundingClientRect().top < window.innerHeight * 0.25) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    // The tapped step goes to the top with its picture under it. Where the two don't
    // both fit (a phone with the browser's toolbars showing), it scrolls on just far
    // enough for the picture's end to be on screen (the guest's own claim is among its
    // last rows), and never past the picture's own top.
    const GAP = 12
    const stepTop = revealFrom.getBoundingClientRect().top
    const box = frame.getBoundingClientRect()
    const toFitEnd = box.bottom - (window.innerHeight - GAP)
    const by = Math.min(box.top - GAP, Math.max(stepTop - GAP, toFitEnd))
    window.scrollBy({ top: by, behavior: reduce ? 'auto' : 'smooth' })
  }, [revealFrom, step])
  const guestPath = exampleHref ?? SAMPLE_PATH
  // Where the guest page's drawn controls go: the live example (or /create without one).
  const claimHref = exampleHref ?? '/create'
  const address = `yourparties.com${STEPS[step].path ?? guestPath}`

  return (
    <>
      <div className="how__head">
        <h2 className="how__title">Three steps, one link.</h2>
        <p className="how__lede">
          Pick a step to see the actual screen.
          {exampleHref ? (
            <>
              {' '}
              <span className="how__lede-more">
                Or skip the tour and <a href={exampleHref} className="how__skip">open the live example</a>.
              </span>
            </>
          ) : null}
        </p>
      </div>

      <div className="how__grid">
        <ol className="steps">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <button
                type="button"
                className={`step${step === i ? ' step--on' : ''}`}
                aria-current={step === i ? 'step' : undefined}
                onClick={(e) => {
                  setStep(i)
                  setRevealFrom(e.currentTarget)
                }}
              >
                <span className="step__num">{i + 1}</span>
                <span className="step__text">
                  <strong className="step__title">{s.title}</strong>
                  <span className="step__body">{s.body}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>

        <div className="preview-frame" id="how-preview" ref={frameRef}>
          <div className="preview-frame__chrome" aria-hidden>
            <span className="preview-frame__dot" />
            <span className="preview-frame__dot" />
            <span className="preview-frame__dot" />
            <span className="preview-frame__url">{address}</span>
          </div>
          <p className="sr-only" aria-live="polite">{STEPS[step].describe}</p>

          {step === 0 && (
            <div className="mock mock--create" aria-hidden>
              <h3 className="mock__h3 mock__h3--tight">Your turn to host.</h3>
              <p className="mock__p">Start simple. Add the details later.</p>
              <p className="mock__label">Party name</p>
              <div className="mock__field">{partyTitle}</div>
              <div className="mock__two">
                <div>
                  <p className="mock__label">
                    When <span className="mock__opt">(optional)</span>
                  </p>
                  <div className="mock__field">{partyWhen}</div>
                </div>
                <div>
                  <p className="mock__label">
                    Where <span className="mock__opt">(optional)</span>
                  </p>
                  <div className="mock__field">{partyWhere}</div>
                </div>
              </div>
              <p className="mock__label mock__label--gap">Start with a bring-list</p>
              <div className="mock__tiles">
                {TILES.map(({ key, label, Icon }) => (
                  <span key={label} className={`mock__tile${key === templateKey ? ' mock__tile--on' : ''}`}>
                    <Icon width={24} height={24} />
                    <span>{label}</span>
                  </span>
                ))}
              </div>
              <div className="mock__actions">
                <a href="/create" tabIndex={-1} className="btn btn-primary mock__go">Create my party</a>
                <span className="mock__hint">Free to create.</span>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="mock mock--share" aria-hidden>
              <p className="mock__eyebrow mock__eyebrow--go">It&rsquo;s live</p>
              <h3 className="mock__h3 mock__h3--tight">Now invite people</h3>
              <p className="mock__p">
                Paste one link into the group chat. Guests open it in the browser — nothing to
                install, no account.
              </p>
              {/* The link on its own line, so a phone shows all of it; the share
                  options are a picture of the screen's row, not buttons. */}
              <div className="mock__field mock__field--mono mock__field--link">yourparties.com{guestPath}</div>
              <div className="mock__share">
                <span className="mock__ghost">Copy link</span>
                <span className="mock__ghost">WhatsApp</span>
                <span className="mock__ghost">Email</span>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="mock mock--pitch">
              <div className="mock__invite" aria-hidden>
                {cover}
                <div className="mock__invite-body">
                  <h3 className="mock__h3 mock__h3--invite">{partyTitle}</h3>
                  <p className="mock__when">{partyWhen}<span className="sep">·</span>{partyWhere}</p>
                  <div className="mock__field">{GUEST}</div>
                  <div className="mock__rsvp">
                    <a href={claimHref} tabIndex={-1} className="mock__rsvp-opt mock__rsvp-opt--on mock__go">Going</a>
                    <a href={claimHref} tabIndex={-1} className="mock__rsvp-opt mock__go">Maybe</a>
                    <a href={claimHref} tabIndex={-1} className="mock__rsvp-opt mock__go">Can&rsquo;t go</a>
                  </div>
                  <p className="mock__saved">Saved ✓ See you there, {GUEST}.</p>
                </div>
              </div>
              <div className="mock__board">
                <div className="mock__tabs" aria-hidden>
                  <span className="mock__tab mock__tab--on">Bring list</span>
                  <span className="mock__tab">Playlist<span className="sep">·</span>{songs}</span>
                  <span className="mock__tab">Who&rsquo;s coming<span className="sep">·</span>{going}</span>
                </div>
                <div aria-hidden>
                  {items.map((it) => {
                      // What the hero can't show: the guest's own mark. The row the replying
                      // guest has claimed is theirs, as the real page draws it.
                      const mine = it.claims?.find((c) => c.name === GUEST)
                      return (
                    <div key={it.name} className={`mock__row${mine ? ' mock__row--mine' : ''}`}>
                      <span className="item__icon">
                        <ItemIcon name={it.name} icon={it.icon} className="mock__row-icon" />
                      </span>
                      <span className="mock__row-text">
                        <strong>{it.name}</strong>
                        {mine ? (
                          <>
                            <small>
                              {GUEST} · {mine.qty}
                              <span className="mock__you">you</span>
                            </small>
                            {/* As the real row: her claim, and what the list still needs. */}
                            {it.left ? <small>{it.left} more needed</small> : null}
                          </>
                        ) : (
                          <small className={it.left ? undefined : 'mock__row-done'}>
                            {it.left ? `${it.left} more needed` : 'All sorted ✓'}
                          </small>
                        )}
                      </span>
                      {mine ? (
                        <a href={claimHref} tabIndex={-1} className="mock__claim mock__go">
                          Change
                        </a>
                      ) : it.left ? (
                        <a href={claimHref} tabIndex={-1} className="mock__claim mock__go">
                          I&rsquo;ll bring this
                        </a>
                      ) : null}
                    </div>
                    )
                  })}
                </div>
                {exampleHref ? (
                  <a href={exampleHref} className="mock__try">Try it on the live example →</a>
                ) : null}
              </div>
            </div>
          )}
          {/* The create bar on phones steps aside while this, the picture's end, is under it. */}
          <span id="how-preview-end" className="preview-frame__end" aria-hidden />
        </div>

        {/* Under the steps on a desktop, under the picture on a phone (where the
            picture follows the steps directly, so a tap changes it in view). */}
        <p className="steps__after">
          After the party the same link turns into the recap: photos, who came, and the playlist.
        </p>
      </div>
    </>
  )
}
