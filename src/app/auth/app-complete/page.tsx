import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Back to the app · YourParties',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

// Where a Google or Apple sign-in started from the native app hands its result back
// (appAuthCompleteUrl in src/lib/app-auth.ts). The app claims this path as a
// verified universal link / App Link, so on the phone that asked, the sign-in sheet
// returns the code to the app and this page never shows. Anywhere else — a browser
// that a sign-in link was forwarded or phished into — it lands here, and the page
// deliberately does nothing with the code: no button, no link to the app, nothing
// rendered from the query. Terminal: it never redirects.
export default function AppCompletePage() {
  return (
    <main className="shell">
      <header className="page-head">
        <h1>Finish in the app</h1>
      </header>
      <section className="card">
        <p className="muted" style={{ marginTop: 0 }}>
          This page finishes signing in to the YourParties app, and only works inside the app
          on the phone that started it. Open the YourParties app and sign in from there.
        </p>
        <p className="muted" style={{ marginTop: 14, fontSize: '0.9rem' }}>
          Didn&rsquo;t start a sign-in? Nothing has happened, and you can close this page. Want
          the website instead? <Link href="/signin">Sign in on the web</Link>.
        </p>
      </section>
    </main>
  )
}
