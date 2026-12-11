import type { Metadata } from 'next'
import Link from 'next/link'
import { BackHome } from '@/components/Logo'

export const metadata: Metadata = {
  title: 'How we treat your guests · YourParties',
  description:
    'No accounts for guests, no ads, no third-party trackers, and party pages kept out of search engines.',
  alternates: { canonical: '/trust' },
}

// Every promise here is a claim about the code, not an aspiration. Re-check the one
// you touch when you change what backs it:
// - no guest accounts: the guest token cookie (src/lib/identity.ts, src/middleware.ts)
// - hidden from search: robots noindex in generateMetadata (src/app/p/[slug]/page.tsx)
//   plus an X-Robots-Tag header on every /p/* response, OG image and .ics included
//   (next.config.mjs)
// - host link secret: guest reads select PARTY_PUBLIC_COLUMNS only (src/lib/types.ts)
// - guest emails: email-consent.ts (confirm first) and guest-mail.ts (suppressions)
// - food needs host-only: rsvps.dietary reaches only the host branch of loadGuestData
//   (src/lib/parties.ts); the guest's own ticks come back as myDietary. Pinned by
//   test/integration/food-needs.test.ts. The consent wording (a tick agrees to share
//   it with the host; untick to take it back) is in RsvpWidget.tsx, pinned by
//   test/unit/food-needs-client.test.ts.
// - unsubscribe: email_suppressions, permanent by design (src/app/unsubscribe). Host
//   sign-in mail bypasses it (src/actions/account.ts), so the copy says "party emails".
// - photo metadata: prepareUpload re-encodes without withMetadata() (src/lib/image.ts)
// - deletion: deletePartyWithFiles purges storage before the row (src/lib/storage.ts),
//   and deleteAccount runs it for every party the account owns (src/lib/host-account.ts);
//   date votes (date_options/date_votes, 0041) cascade with the party row
// - no ads or third-party trackers: no analytics SDK in layout.tsx, and the one in
//   package.json (@vercel/analytics: cookieless, no cross-site tracking, run by our
//   host) renders on the landing page only (test/unit/landing-analytics.test.ts) and
//   is disclosed on /privacy; @vercel/speed-insights (cookieless; PageSpeed.tsx sends
//   no address but those two pages', query string cut: speed-event.ts) renders on the
//   landing page and /create only (same test); nor an analytics or crash SDK in mobile/package.json (FCM is set up without
//   Firebase Analytics; crash reports come from Xcode Organizer and Play Vitals).
//   Our own funnel events (ViewTracker, src/actions/track.ts) are first-party and
//   disclosed on /privacy, which is why this says "third-party". Turnstile loads on
//   /create for suspected abusers only, so don't widen this to "no third-party scripts".
// The legal detail lives on /privacy; this page links there rather than repeating it.
export default function TrustPage() {
  return (
    <main className="shell">
      <header className="page-head">
        <BackHome />
        <h1>How we treat your guests</h1>
        <p className="muted">
          When you send a YourParties link, you&rsquo;re vouching for it. Here&rsquo;s what your
          guests can count on.
        </p>
      </header>

      <div className="prose">
        <ul>
          <li>
            <strong>No accounts, no passwords.</strong> Guests open your link and join in. There
            is nothing to sign up for and no app to install.
          </li>
          <li>
            <strong>Party pages stay out of search engines.</strong> We tell search engines not to
            list them, so the way in is the link you share.
          </li>
          <li>
            <strong>Your host link stays private.</strong> It never appears on the guest page, so
            guests can&rsquo;t change the party.
          </li>
          <li>
            <strong>Guest email addresses stay private.</strong> Giving one is optional. It is
            never shown to you or to other guests, we ask the guest to confirm it before we send
            anything else, and we never use it for marketing.
          </li>
          <li>
            <strong>Food needs are for you only.</strong> Guests can tick what they can&rsquo;t
            eat or drink when they reply, and a tick is them agreeing to share it with you. You see
            it; other guests never do. Nothing is ticked for them, and they can untick it any time.
            An item you add for a need goes on the bring list guests see, but for an allergy,
            halal or kosher it never shows how many ticked it.
          </li>
          <li>
            <strong>Unsubscribing is permanent.</strong> Every party email has an unsubscribe
            link, and it stops party emails to that address for every party, for good.
          </li>
          <li>
            <strong>Photo locations are removed.</strong> We strip location and camera details
            from every photo before it&rsquo;s stored.
          </li>
          <li>
            <strong>Deleting a party deletes everything on it.</strong> Photos go first, then the
            page with its RSVPs, date votes, claims, songs and email addresses. A host who deletes their
            account deletes every party saved to it the same way.
          </li>
          <li>
            <strong>No ads and no third-party trackers.</strong> We don&rsquo;t sell
            anyone&rsquo;s information. Our home page counts visits through our host, without
            cookies, and it and the create page time how fast they load; party pages do
            neither. The app has no analytics or
            crash-reporting kit either.
          </li>
        </ul>

        <p>
          The full detail of what we store, and for how long, is in our{' '}
          <Link href="/privacy">privacy policy</Link>.
        </p>
      </div>
    </main>
  )
}
