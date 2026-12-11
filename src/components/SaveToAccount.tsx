'use client'

import Link from 'next/link'
import { useState, useTransition } from 'react'
import { saveToMyAccount } from '@/actions/account'
import { LiveError } from '@/components/LiveError'
import { useEmailLink } from '@/components/use-email-link'
import { focusOnMount } from '@/components/use-focus-keeper'
import { orOffline } from '@/lib/offline'
import type { AccountState } from '@/lib/types'

// "Don't lose this party": the fix for lost host links. Anonymous hosts get an
// emailed link that signs them in AND saves this party; signed-in hosts save in
// one tap. The host token is only ever sent back to the server, which re-verifies it.
//
// variant: 'card' (default) is the original self-contained card; 'inline' drops
// the card chrome and heading — one row (input + button) for an anonymous host, a
// single line otherwise. Used by the /created host-link card and the dashboard's
// Privacy card, which supply their own labels.
export function SaveToAccount({
  slug,
  hostToken,
  account,
  variant = 'card',
}: {
  slug: string
  hostToken: string
  account: AccountState
  variant?: 'card' | 'inline'
}) {
  // The save action revalidates the host route and /parties, but NOT this card's
  // other home, /created/[hostToken] — so this client flag is what flips the card
  // there. On the host dashboard the post-action re-render refreshes it too.
  const [saved, setSaved] = useState(false)
  const [savePending, startSave] = useTransition()
  const [saveError, setSaveError] = useState<string | null>(null)
  const link = useEmailLink({ slug, host_token: hostToken })

  const base = () => {
    const fd = new FormData()
    fd.set('slug', slug)
    fd.set('host_token', hostToken)
    return fd
  }

  const inline = variant === 'inline'

  if (account.kind === 'owned' || (account.kind === 'signed-in' && saved)) {
    if (inline) {
      return (
        <p className="save-inline__line">
          <span className="badge badge--done">Saved</span>
          <span>
            Saved to {account.email}. <Link href="/parties">My parties →</Link>
          </span>
        </p>
      )
    }
    return (
      <section className="card">
        <div className="card__head">
          <h2 className="card__title">Saved to your account</h2>
          <span className="badge badge--done">Saved</span>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Find it any time under {account.email}. <Link href="/parties">Go to My parties →</Link>
        </p>
      </section>
    )
  }

  if (account.kind === 'saved-signed-out') {
    if (inline) {
      return (
        <p className="save-inline__line">
          <span className="badge badge--done">Saved</span>
          <span>
            Saved to an account. If it&rsquo;s yours, <Link href="/signin">sign in</Link> to see it.
          </span>
        </p>
      )
    }
    return (
      <section className="card">
        <div className="card__head">
          <h2 className="card__title">Saved to an account</h2>
          <span className="badge badge--done">Saved</span>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          If it&rsquo;s yours, <Link href="/signin">sign in</Link> to see it under My parties.
        </p>
      </section>
    )
  }

  if (account.kind === 'owned-by-other') {
    if (inline) {
      return (
        <p className="save-inline__line">
          <span className="badge">Saved elsewhere</span>
          <span>This party belongs to a different email address. The host link still works.</span>
        </p>
      )
    }
    return (
      <section className="card">
        <h2 className="card__title">Saved to another account</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          This party belongs to a different email address. Its host link still works as normal.
        </p>
      </section>
    )
  }

  if (account.kind === 'signed-in') {
    const save = () => {
      if (savePending) return
      setSaveError(null)
      startSave(async () => {
        const res = await orOffline(saveToMyAccount(base()))
        if (res.ok) setSaved(true)
        else setSaveError(res.error)
      })
    }
    if (inline) {
      return (
        <div className="save-inline">
          <button className="btn btn-primary btn-block" onClick={save} aria-disabled={savePending || undefined}>
            {savePending ? 'Saving…' : `Save to ${account.email}`}
          </button>
          <LiveError error={saveError} />
        </div>
      )
    }
    return (
      <section className="card">
        <h2 className="card__title">Don&rsquo;t lose this party</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Save it to {account.email} and it&rsquo;ll be waiting under My parties.
        </p>
        <button className="btn btn-primary btn-block" onClick={save} aria-disabled={savePending || undefined}>
          {savePending ? 'Saving…' : 'Save to my account'}
        </button>
        <LiveError error={saveError} />
      </section>
    )
  }

  // Guard the fall-through: without it, a future AccountState kind would silently
  // render the email form below (TypeScript narrows, it doesn't exhaust).
  if (account.kind !== 'anon') return null

  if (inline) {
    return (
      <div className="save-inline">
        {/* The sent line replaces the form and its focused button: focus moves
            to it, which is also how a screen reader hears it. */}
        {link.sentTo ? (
          <p className="ok" tabIndex={-1} ref={focusOnMount} style={{ margin: 0 }}>
            Check your inbox. We&rsquo;ve sent a link to {link.sentTo}. It works once and expires
            in 20 minutes.
          </p>
        ) : (
          <>
            <form className="save-inline__form" onSubmit={link.onSubmit}>
              <input
                className="input"
                type="email"
                name="email"
                inputMode="email"
                autoComplete="email"
                placeholder="you@email.com"
                aria-label="Your email"
                required
                maxLength={200}
              />
              <button className="btn btn-primary" type="submit" aria-disabled={link.pending || undefined}>
                {link.pending ? 'Sending…' : 'Email it to me'}
              </button>
            </form>
            <LiveError error={link.error} />
          </>
        )}
      </div>
    )
  }

  return (
    <section className="card">
      <h2 className="card__title">Don&rsquo;t lose this party</h2>
      {link.sentTo ? (
        <p className="ok" tabIndex={-1} ref={focusOnMount}>
          Check your inbox. We&rsquo;ve sent a link to {link.sentTo}. It works once and expires in
          20 minutes.
        </p>
      ) : (
        <>
          <p className="muted" style={{ marginTop: 0 }}>
            Save it to your email and you can get back to it any time. No password, just a link.
          </p>
          <form onSubmit={link.onSubmit}>
            <label className="label" htmlFor="save-email">Your email</label>
            <input
              id="save-email"
              className="input"
              type="email"
              name="email"
              inputMode="email"
              autoComplete="email"
              placeholder="you@email.com"
              required
              maxLength={200}
            />
            <button
              className="btn btn-primary btn-block"
              type="submit"
              aria-disabled={link.pending || undefined}
              style={{ marginTop: 12 }}
            >
              {link.pending ? 'Sending…' : 'Email me a link'}
            </button>
          </form>
          <LiveError error={link.error} />
        </>
      )}
    </section>
  )
}
