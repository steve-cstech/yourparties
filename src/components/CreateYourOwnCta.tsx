'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { recordCtaClick } from '@/actions/track'
import { createCtaHref } from '@/lib/pass-on-text'
import { hostSource, withSource } from '@/lib/host-source'

interface Props {
  slug: string
  surface: string
  // 'espresso' is the recap's dark card (desktop); the sticky bar is its mobile twin.
  variant: 'sticky' | 'card' | 'espresso'
  // After the party (recap) the guest has actually experienced it, so "Loved this?"
  // is earned. Before it, the pitch is "planning something too?".
  afterParty?: boolean
  // "Your turn next": the host passed the party on (passOnCta), so the one call to
  // action asks the guest to host the next one and goes to /create with
  // via=pass_on. The server decides whether that pickup is honoured, and only then
  // does /create carry the party's name over, so the card promises the bring-list
  // alone (every viewer gets that).
  passOn?: { lead: string; ask: string } | null
  onDismiss?: () => void
}

// "Throw your own party" — the conversion surface. Logs cta_clicked, then routes
// to /create?from={slug} so attribution can be stamped on the new party.
export function CreateYourOwnCta({ slug, surface, variant, afterParty = false, passOn = null, onDismiss }: Props) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const href = createCtaHref(slug, passOn)

  const go = () => {
    startTransition(async () => {
      try {
        await recordCtaClick(slug, surface)
      } catch {
        /* never block conversion on telemetry */
      }
      // A source carried in this page's address (the live example, reached from the
      // landing page with ?ref=) goes on to /create. Read at click time, in the browser.
      router.push(withSource(href, hostSource(window.location.search, '', window.location.host)))
    })
  }

  if (variant === 'espresso' && passOn) {
    return (
      <aside className="recap-next rise rise-2" aria-label="Host the next one">
        <p className="recap-next__eyebrow">{passOn.lead}</p>
        <p className="recap-next__copy">
          {passOn.ask} Your page starts with this party&rsquo;s bring-list, ready to tweak.
        </p>
        <button className="btn btn-light" onClick={go} disabled={pending}>
          {pending ? 'One sec…' : 'Host the next one'}
        </button>
      </aside>
    )
  }

  if (variant === 'espresso') {
    return (
      <aside className="recap-next rise rise-2" aria-label="Create your own party">
        <p className="recap-next__eyebrow">Loved this?</p>
        <p className="recap-next__copy">
          Throw the next one. Your page starts with this bring-list, ready to tweak.
        </p>
        <button className="btn btn-light" onClick={go} disabled={pending}>
          {pending ? 'One sec…' : 'Throw the next one'}
        </button>
      </aside>
    )
  }

  if (variant === 'card') {
    return (
      <aside className="peak-card rise" aria-label="Create your own party">
        <div className="peak-card__body">
          <strong>{afterParty ? 'Loved this?' : 'Planning something too?'}</strong>
          <p className="muted">
            {afterParty
              ? 'Make your own party page with the same vibe and starter list, ready to tweak. Free, and done in about 30 seconds.'
              : 'Your own page starts with this bring-list, ready to tweak. Free, 30 seconds.'}
          </p>
        </div>
        <div className="row peak-card__actions">
          <button className="btn btn-primary" onClick={go} disabled={pending}>
            {pending ? 'One sec…' : afterParty ? 'Throw the next one' : 'Make mine'}
          </button>
          {onDismiss && (
            <button className="btn btn-ghost" onClick={onDismiss} disabled={pending}>
              Maybe later
            </button>
          )}
        </div>
      </aside>
    )
  }

  const label = passOn ? (
    <>
      <span className="sticky-cta__lead">{passOn.lead} </span>
      <span className="sticky-cta__tail">{passOn.ask} →</span>
    </>
  ) : afterParty ? (
    <>
      Loved this? <span className="sticky-cta__tail">Throw the next one →</span>
    </>
  ) : (
    <>
      <span className="sticky-cta__lead">Planning something? </span>
      <span className="sticky-cta__tail">Make yours in 30s →</span>
    </>
  )

  return (
    <div className="sticky-cta">
      <button className="btn btn-primary btn-block" onClick={go} disabled={pending}>
        {pending ? 'One sec…' : label}
      </button>
    </div>
  )
}
