import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Open the app · YourParties',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

// The emailed sign-in link for the native app. On the phone with the app, the link
// opens the app directly (it's a verified universal link / App Link), and the app
// redeems the token with the verifier only that phone holds. This page is what
// shows when it didn't: another device, no app, or a mail app that opened the link
// in its own browser. It deliberately offers NO way to pass the token on (no
// yourparties:// button): any app can register that scheme, so a link someone else
// requested for this address would hand its token to their app. It never consumes
// the token and never redirects, so a link scanner's GET changes nothing.
export default function AppVerifyPage() {
  return (
    <main className="shell">
      <header className="page-head">
        <h1>Open this link in the app</h1>
      </header>
      <section className="card">
        <p className="muted" style={{ marginTop: 0 }}>
          This sign-in link only works in the YourParties app, on the phone where you asked for
          it. On that phone, open the email in your mail app and tap the link. If it opened in a
          browser instead, ask for a new link from the app and open it from the Mail or Gmail app.
        </p>
        <p className="muted" style={{ marginTop: 14, fontSize: '0.9rem' }}>
          Didn&rsquo;t ask for this? Nothing happens unless the link is opened in the app, so you
          can ignore it. Want the website instead? <Link href="/signin">Sign in on the web</Link>.
        </p>
      </section>
    </main>
  )
}
