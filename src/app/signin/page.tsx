import type { Metadata } from 'next'
import Link from 'next/link'
import { BackHome } from '@/components/Logo'
import { getSignedInHost } from '@/lib/host-session'
import { SignOutButton } from '@/components/SignOutButton'
import { SignInForm } from '@/components/SignInForm'
import { appleEnabled, googleEnabled } from '@/lib/social-auth'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Sign in · YourParties',
  robots: { index: false, follow: false },
}

// Optional host accounts: Google, Apple, or a one-time emailed link — no
// passwords anywhere. Signing in only ever makes the host's own parties
// findable; it never gates creating or hosting. Guests are NEVER asked to sign
// in.
//
// The social buttons are plain anchors to /auth/oauth/[provider]/start — the
// whole flow is server-side, so this page adds no client JS. A provider's
// button is hidden (and its routes inert) when its env is unset, and both hide
// behind SOCIAL_SIGNIN_DISABLED — the same fail-inert pattern as Spotify.
//
// NOTE: this page deliberately RENDERS its states instead of redirecting (e.g. a
// signed-in visitor gets an "already signed in" card, not a bounce to /parties).
// It is a target of confirmSignIn's action redirect, and an action-redirect
// target that itself redirects sends the Next client router into a retry loop
// (observed: /signin?error=expired → 307 /parties → /signin?error=expired …).
// The social callbacks redirect here with ?error=… for the same reason.
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>
}) {
  const host = await getSignedInHost()
  const { error } = await searchParams
  const google = googleEnabled()
  const apple = appleEnabled()

  if (host) {
    return (
      <main className="shell">
        <header className="page-head">
          <h1>Sign in</h1>
          <p className="muted">You&rsquo;re already signed in as {host.email}.</p>
        </header>
        <section className="card">
          <Link className="btn btn-primary btn-block" href="/parties">
            Go to My parties
          </Link>
          <SignOutButton block style={{ marginTop: 12 }} />
        </section>
      </main>
    )
  }

  const errorMessage =
    error === 'expired'
      ? 'That link has already been used or has expired. Enter your email for a fresh one.'
      : error === 'denied'
        ? 'You cancelled that sign-in, so nothing changed. Try again, or use an email link below.'
        : error === 'oauth'
          ? 'That sign-in didn\u2019t complete. Try again, or use an email link below.'
          : error === 'rate'
            ? 'Too many attempts. Give it a few minutes and try again.'
            : error === 'link_email'
              ? 'That email already has a YourParties account. Use an email link below to sign in to it.'
              : error === 'email_link_only'
                ? 'Google sign-in works for Gmail and Google Workspace addresses. For this address, use an email link below.'
                : null

  const providers = (google ? 1 : 0) + (apple ? 1 : 0)

  return (
    <main className="shell signin">
      <header className="page-head">
        <BackHome />
        <h1 className="signin__title">
          Hosts, sign in.
          <br />
          Guests never need to.
        </h1>
        <p className="muted">
          Keeps every party you&rsquo;ve thrown in one place. No password &mdash; just a link.
        </p>
      </header>
      {errorMessage && (
        <p className="error" role="alert">
          {errorMessage}
        </p>
      )}
      <SignInForm />
      {providers > 0 && (
        <>
          <p className="signin__or" aria-hidden>
            <span>or</span>
          </p>
          <div className="signin__social">
            {google && (
              <a
                className={providers === 1 ? 'btn btn-ghost signin__social--full' : 'btn btn-ghost'}
                href="/auth/oauth/google/start"
              >
                <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
                Google
              </a>
            )}
            {apple && (
              <a
                className={providers === 1 ? 'btn btn-ghost signin__social--full' : 'btn btn-ghost'}
                href="/auth/oauth/apple/start"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 814 1000"
                  aria-hidden="true"
                  style={{ fill: 'var(--ink)' }}
                >
                  <path d="M788.1 340.9c-5.8 4.5-108.2 62.2-108.2 189.6 0 147.9 129.9 200.5 129.9 200.5-.6 1-25.1 84.2-82.7 165.7-51.5 72.7-105.3 145.4-188.6 145.4s-102-65.5-195.1-65.5c-90.9 0-123 67.3-199.7 67.3-74.3 0-126.3-72.7-185.8-161.5C-8 733 4.4 491.6 120.4 401.2c60.1-46.7 110.3-60.3 158.7-60.3 74.9 0 129.5 65.6 195.1 65.6 63.3 0 101.4-53.3 197.7-53.3 40.7 0 83.5 6.9 116.2 23.7zM542.5 229.3c38.8-46 66.4-109.9 66.4-173.9 0-8.9-.7-17.8-2.4-25.1-63.6 2.1-139.4 42.3-185.2 95.3-35.9 41.2-69.4 105-69.4 170.1 0 9.9 1.7 19.9 2.4 23.1 3.8.7 10 1.4 17.8 1.4 56.5 0 128.6-37.9 170.4-90.9z" />
                </svg>
                Apple
              </a>
            )}
          </div>
        </>
      )}
    </main>
  )
}
