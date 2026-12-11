import type { Metadata } from 'next'

// Offline fallback, precached by public/sw.js and served when a navigation fails —
// at the address the visitor asked for (a party's own link), not at /offline. Only
// this HTML is cached, so nothing here may need the app's JavaScript: "Try again" is
// a plain link to the current address (href="" reloads it), and a tiny inline
// script reloads by itself when the connection comes back. Static (no cookies, no
// data) so it renders from cache with no network at all. Bump CACHE_NAME in sw.js
// whenever this page changes, or phones keep the old copy.
export const metadata: Metadata = {
  title: 'Offline · YourParties',
  description: 'You’re offline.',
}

// Opened at /offline itself (not as a stand-in for a failed page), there is nothing
// to reload: "Try again" goes home instead, and so does the return of the connection.
const RELOAD_WHEN_ONLINE =
  "(function(){var home=location.pathname==='/offline';" +
  "if(home){var a=document.getElementById('offline-retry');if(a)a.setAttribute('href','/')}" +
  "window.addEventListener('online',function(){if(home)location.href='/';else location.reload()})})()"

export default function OfflinePage() {
  return (
    <main className="shell">
      <section className="card" style={{ marginTop: 40 }}>
        <h1 className="card__title">You&rsquo;re offline</h1>
        <p className="muted" style={{ marginTop: 0 }}>
          YourParties needs a connection to load a party. The guest list and bring-list are always
          live, so nobody claims the same thing twice.
        </p>
        <p className="hint">
          Reconnect and try again. If you were part-way through adding something, it won&rsquo;t have
          saved.
        </p>
        {/* A plain anchor, not a router Link: the router's JavaScript isn't cached. */}
        {/* suppressHydrationWarning: at /offline the inline script below rewrites href. */}
        <a
          id="offline-retry"
          className="btn btn-primary btn-block"
          href=""
          style={{ marginTop: 14 }}
          suppressHydrationWarning
        >
          Try again
        </a>
      </section>
      <script dangerouslySetInnerHTML={{ __html: RELOAD_WHEN_ONLINE }} />
    </main>
  )
}
