import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import Link from 'next/link'
import { confirmSignIn } from '@/actions/account'
import { ReadySubmit } from '@/components/ReadySubmit'
import { peekLoginToken } from '@/lib/host-auth'
import { getSignedInHost } from '@/lib/host-session'
import { reportError } from '@/lib/monitoring'

export const metadata: Metadata = {
  title: 'Confirm sign-in · YourParties',
  robots: { index: false, follow: false },
}

// Confirm-by-POST: the GET deliberately does NOT consume the token, so email link
// scanners that prefetch URLs can't burn the single-use link. Nothing happens
// until the user presses the button, which POSTs the token to the server action
// (which consumes it atomically, sets the session cookie, and redirects).
//
// The page names the account the link signs into (a read-only peek), so a
// forwarded link can't quietly sign someone into a stranger's account, and warns
// when the browser is already signed in as someone else. Showing the address to
// whoever holds the link is no new exposure: holding it already means being able
// to sign in as that account. Every branch renders — this is an action-redirect
// target and must terminate, never redirect().
export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>
}) {
  const { token } = await searchParams
  // The peek's three answers: an address, null for no live link, or undefined when
  // the lookup itself failed (the database, not the link). That last one is
  // reported and the form still renders, just without naming the account: the
  // button is what consumes the token, and a render error here would be a dead end
  // for a working link.
  const [email, current] = token
    ? await Promise.all([
        peekLoginToken(token).catch((err: unknown): undefined => {
          reportError('session', 'peeking the sign-in link failed', { err, throttle: 'session:peek' })
          return undefined
        }),
        getSignedInHost(),
      ])
    : [null, null]
  const switching = !!email && current !== null && current.email !== email

  const problem = !token
    ? 'This link is missing its sign-in key, so it can’t be confirmed.'
    : email === null
      ? 'That link has expired or was already used. Links work once and expire 20 minutes after they were sent.'
      : null
  if (problem) return <Problem>{problem}</Problem>

  return (
    <main className="shell">
      <header className="page-head">
        <h1>Confirm it’s you</h1>
      </header>
      <section className="card">
        {email && (
          <p style={{ marginTop: 0 }}>
            Sign in as <strong>{email}</strong>
          </p>
        )}
        {switching && (
          <p className="muted" role="status">
            You&rsquo;re signed in as {current.email}. Continuing switches to {email}.
          </p>
        )}
        <p className="muted">
          Press the button to finish signing in. The link works once and expires 20 minutes
          after it was sent.
        </p>
        <form action={confirmSignIn}>
          <input type="hidden" name="token" value={token} />
          <ReadySubmit className="btn btn-primary btn-block">
            {switching ? `Switch to ${email}` : 'Confirm and sign in'}
          </ReadySubmit>
        </form>
        <p className="muted" style={{ marginTop: 14, fontSize: '0.9rem' }}>
          Didn&rsquo;t request this? Safe to ignore: nothing happens unless you press the
          button.
        </p>
      </section>
    </main>
  )
}

function Problem({ children }: { children: ReactNode }) {
  return (
    <main className="shell">
      <header className="page-head">
        <h1>That link didn’t work</h1>
      </header>
      <section className="card">
        <p className="muted" style={{ marginTop: 0 }}>
          {children}
        </p>
        <Link className="btn btn-primary btn-block" href="/signin">
          Get a new link
        </Link>
      </section>
    </main>
  )
}
