import type { Metadata } from 'next'
import { unsubscribeGuestEmail } from '@/actions/guest-email'
import { ReadySubmit } from '@/components/ReadySubmit'

export const metadata: Metadata = {
  title: 'Unsubscribe · YourParties',
  robots: { index: false, follow: false },
}

// The footer link in every guest email lands here. Unsubscribing is a POST (a
// scanner prefetching the link must not unsubscribe anyone); the action redirects
// back with ?result=, which this page renders and never redirects on.
export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ e?: string; t?: string; result?: string }>
}) {
  const { e, t, result } = await searchParams

  let title: string
  let body: React.ReactNode
  if (result === 'done') {
    title = 'You’re unsubscribed'
    body = (
      <p className="muted" style={{ marginTop: 0 }}>
        We won&rsquo;t email this address about any party again. Changed your mind? Email{' '}
        <a href="mailto:privacy@yourparties.com">privacy@yourparties.com</a> from this address
        and we&rsquo;ll turn emails back on.
      </p>
    )
  } else if (result === 'invalid' || result === 'error' || !e || !t) {
    title = 'That didn’t work'
    body = (
      <p className="muted" style={{ marginTop: 0 }}>
        {result === 'error'
          ? 'Something went wrong on our side. Please try the link again in a minute.'
          : 'This unsubscribe link is incomplete. Use the link at the bottom of the email you received.'}
      </p>
    )
  } else {
    title = 'Unsubscribe'
    body = (
      <>
        <p className="muted" style={{ marginTop: 0 }}>
          Stop all YourParties emails to <strong>{e}</strong>: reminders, recaps and host
          updates, for every party.
        </p>
        <form action={unsubscribeGuestEmail}>
          <input type="hidden" name="e" value={e} />
          <input type="hidden" name="t" value={t} />
          <ReadySubmit className="btn btn-primary btn-block">
            Unsubscribe
          </ReadySubmit>
        </form>
      </>
    )
  }

  return (
    <main className="shell">
      <header className="page-head">
        <h1>{title}</h1>
      </header>
      <section className="card">{body}</section>
    </main>
  )
}
