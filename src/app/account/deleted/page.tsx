import type { Metadata } from 'next'
import Link from 'next/link'
import { BackHome } from '@/components/Logo'

export const metadata: Metadata = {
  title: 'Account deleted · YourParties',
  robots: { index: false, follow: false },
}

// The end of account deletion: a terminal page (it renders, never redirects),
// because deleteMyAccount redirects here. `apple=1` means an Apple sign-in we
// couldn't revoke ourselves (TN3194's manual path), so the user is asked to.
export default async function AccountDeletedPage({
  searchParams,
}: {
  searchParams: Promise<{ apple?: string }>
}) {
  const { apple } = await searchParams
  return (
    <main className="shell">
      <header className="page-head">
        <BackHome />
        <h1>Your account is deleted</h1>
        <p className="muted">Your account and every party saved to it are gone, and you&rsquo;re signed out.</p>
      </header>
      <section className="card">
        <div className="prose">
          {apple === '1' && (
            <p>
              <strong>One more step for Apple.</strong> You signed in with Apple, so YourParties may still be
              listed in your Apple account. To remove it, open Settings on your iPhone or iPad, tap your name,
              then Sign in with Apple, choose YourParties and tap Stop Using Apple ID. On the web, go to
              account.apple.com, then Sign-In and Security, then Sign in with Apple.
            </p>
          )}
          <p>
            You can still host without an account whenever you like. Questions? Email{' '}
            <a href="mailto:privacy@yourparties.com">privacy@yourparties.com</a>.
          </p>
        </div>
        <Link className="btn btn-primary btn-block" href="/">
          Back to YourParties
        </Link>
      </section>
    </main>
  )
}
