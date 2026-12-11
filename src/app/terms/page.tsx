import type { Metadata } from 'next'
import Link from 'next/link'
import { BackHome } from '@/components/Logo'

export const metadata: Metadata = {
  title: 'Terms · YourParties',
  description:
    'The terms for using YourParties: what you can post, how to report a problem, payment links and complaints.',
  alternates: { canonical: '/terms' },
}

export default function TermsPage() {
  return (
    <main className="shell">
      <header className="page-head">
        <BackHome />
        <h1>Terms of use</h1>
        <p className="muted">Last updated: 23 November 2026</p>
      </header>

      <div className="prose">
        <h2>The short version</h2>
        <p>
          YourParties is a free tool for organising a party. Be decent to each other, don&rsquo;t
          upload things you shouldn&rsquo;t, and understand that anyone with a party&rsquo;s link
          can see what&rsquo;s on it.
        </p>
        <p>
          These terms cover the YourParties website and the YourParties apps for iPhone and
          Android. Wherever they say &ldquo;the service&rdquo;, they mean all three.
        </p>

        <h2>Using the service</h2>
        <p>
          You must be 13 or older to use YourParties. Accounts are optional and only for hosts
          who want to keep their party links in one place. A party is controlled by whoever
          holds its host link, and a party page can be opened by anyone holding its share link.
          Keep your host link private; anyone with it can edit or delete your party.
        </p>
        <p>
          You can delete your account at any time from{' '}
          <Link href="/account/delete">Delete my account</Link>. Deleting it also deletes every
          party saved to it, for everyone who holds its links, and can&rsquo;t be undone.
        </p>

        <h2>What you post</h2>
        <p>
          You keep ownership of what you add: party details, names, songs and photos. By adding
          it you give us permission to store and display it on that party&rsquo;s page so the
          service can work.
        </p>
        <p>You agree not to upload anything that:</p>
        <ul>
          <li>is unlawful, harassing, hateful, or sexually explicit;</li>
          <li>shows someone who has not agreed to appear;</li>
          <li>infringes someone else&rsquo;s copyright or other rights; or</li>
          <li>is spam, malware, or an attempt to break the service.</li>
        </ul>
        <p>
          Hosts can remove any photo, RSVP, claim or song from their own party, remove a guest
          (which deletes what they added and stops them adding more), and delete the party
          entirely. We refuse some offensive words in guests&rsquo; names, and we can
          remove content or a party that breaks these terms.
        </p>

        <h2>Reporting a problem</h2>
        <p>
          If something on a party page shouldn&rsquo;t be there, tell the host first; they can
          remove it immediately from their host dashboard. Every party page has a{' '}
          <strong>Report this party</strong> link, and photos have their own report link; both
          reach us directly. If that isn&rsquo;t possible, email{' '}
          <a href="mailto:abuse@yourparties.com">abuse@yourparties.com</a> with the party link and
          what&rsquo;s wrong, and we will look at it.
        </p>

        {/* Online Safety Act terms (Ofcom ICU G1): each sentence is a claim about how the
            service runs. Re-check the one you touch:
            - "within 24 hours" is an operating commitment, not code: reports email the
              founders (alertAdminsOfReport, src/lib/reports.ts) and wait in /admin
            - "we do not scan": the only content check is src/lib/content-filter.ts
            - "deleted when removed": deletePartyWithFiles / deletePhotoWithFile
              (src/lib/storage.ts), which is why a removal can't be undone
            - "can't reply to a report": ReportForm collects no contact details */}
        <h2>Illegal content</h2>
        <p>
          Illegal content is not allowed on YourParties. We look at every report within 24
          hours, and a person reads each one. What happens next depends on what it is:
        </p>
        <ul>
          <li>
            <strong>Content that supports terrorism:</strong> we remove it, and take down the
            party it is on, as soon as we see it.
          </li>
          <li>
            <strong>Sexual content involving anyone under 18:</strong> we remove it, and take
            down the party it is on, as soon as we see it. We report it where the law requires
            us to.
          </li>
          <li>
            <strong>Anything else that breaks the law,</strong> such as threats, harassment,
            fraud, or an intimate image shared without consent: we remove it once we have
            checked the report.
          </li>
        </ul>
        <p>
          We do not scan photos or text automatically. We find illegal content through
          reports, and through hosts, who can remove anything on their own party straight
          away. The one automatic check is a list of offensive words that we refuse in
          guests&rsquo; names.
        </p>

        <h2>Complaints and appeals</h2>
        <p>
          Reports sent through the report links are anonymous to the host. We don&rsquo;t ask
          for your contact details there, so we can&rsquo;t reply to them. If you would like a
          reply, email <a href="mailto:abuse@yourparties.com">abuse@yourparties.com</a> instead.
        </p>
        <p>
          If we removed your party or your photo and you think we got it wrong, email the same
          address and tell us why. We will look at it again and reply as quickly as we can.
          Content is deleted when we remove it, so we can&rsquo;t put it back; if we agree we
          were wrong, you are welcome to add it again.
        </p>
        <p>
          You can also email that address if you think we are not following these terms or UK
          online safety law, or that we have wrongly limited what you can say or mishandled
          your privacy.
        </p>

        <h2>Payment links</h2>
        <p>
          A host can add a link so guests can chip in. We only allow links to Monzo, PayPal and
          Revolut, and we are not involved in the payment: we don&rsquo;t process it, hold it, or see it. Any
          money you send is a matter between you and the host, and we can&rsquo;t help recover it.
        </p>

        <h2>Third-party services</h2>
        <p>
          Connecting a party playlist to Spotify is optional and governed by Spotify&rsquo;s own
          terms.
        </p>

        <h2>No guarantees</h2>
        <p>
          YourParties is provided free and as-is. We don&rsquo;t promise it will always be
          available or free of errors, and we are not responsible for anything that happens at
          your actual party. Nothing here limits liability that cannot be limited by law.
        </p>

        <h2>Changes</h2>
        <p>
          We may update these terms. If we make a significant change we will update the date at the
          top of this page. Continuing to use the service means you accept the current version.
        </p>

        <h2>Contact</h2>
        <p>
          YourParties is operated by ClickStart.Tech Limited. Questions:{' '}
          <a href="mailto:hello@yourparties.com">hello@yourparties.com</a>. These terms are governed
          by the law of England and Wales.
        </p>
      </div>
    </main>
  )
}
