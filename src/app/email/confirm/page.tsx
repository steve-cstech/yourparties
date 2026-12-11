import type { Metadata } from 'next'
import Link from 'next/link'
import { confirmGuestEmail } from '@/actions/guest-email'
import { ReadySubmit } from '@/components/ReadySubmit'

export const metadata: Metadata = {
  title: 'Confirm your email · YourParties',
  robots: { index: false, follow: false },
}

// Confirm-by-POST (the /auth/verify pattern): the GET never confirms, so an email
// link scanner can't confirm an address on its owner's behalf. The action redirects
// back here with ?result=, and this page only ever RENDERS that outcome.
export default async function ConfirmEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ k?: string; t?: string; result?: string; p?: string }>
}) {
  const { k, t, result, p } = await searchParams
  const partyHref = p && /^[a-z0-9-]{1,40}$/.test(p) ? `/p/${p}` : null

  if (result === 'confirmed') {
    return (
      <Shell title="You’re confirmed ✓">
        <p className="muted" style={{ marginTop: 0 }}>
          We&rsquo;ll email you about this party. Every email has an unsubscribe link if you change
          your mind.
        </p>
        {partyHref && (
          <Link className="btn btn-primary btn-block" href={partyHref}>
            Back to the party
          </Link>
        )}
      </Shell>
    )
  }
  if (result === 'expired' || result === 'invalid') {
    return (
      <Shell title={result === 'expired' ? 'That link has expired' : 'That link didn’t work'}>
        <p className="muted" style={{ marginTop: 0 }}>
          {result === 'expired'
            ? 'Confirmation links work for 7 days. '
            : 'It may already have been used. '}
          Re-enter your email on the party page and we&rsquo;ll send a fresh one.
        </p>
      </Shell>
    )
  }

  const valid = k === 'rsvp' && !!t
  return valid ? (
    <Shell title="Confirm your email">
      <p className="muted" style={{ marginTop: 0 }}>
        Press the button to get reminders and updates for this party by email.
      </p>
      <form action={confirmGuestEmail}>
        <input type="hidden" name="k" value={k} />
        <input type="hidden" name="t" value={t} />
        <ReadySubmit className="btn btn-primary btn-block">
          Yes, keep me posted
        </ReadySubmit>
      </form>
      <p className="muted" style={{ marginTop: 14, fontSize: '0.9rem' }}>
        Didn&rsquo;t ask for this? Safe to ignore: nothing happens unless you press the button.
      </p>
    </Shell>
  ) : (
    <Shell title="That link didn’t work">
      <p className="muted" style={{ marginTop: 0 }}>
        This link is missing its confirmation key. Re-enter your email on the party page and
        we&rsquo;ll send a fresh one.
      </p>
    </Shell>
  )
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="shell">
      <header className="page-head">
        <h1>{title}</h1>
      </header>
      <section className="card">{children}</section>
    </main>
  )
}
