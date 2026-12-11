import type { Metadata } from 'next'
import Link from 'next/link'
import { BackHome } from '@/components/Logo'

export const metadata: Metadata = {
  title: 'Support · YourParties',
  description:
    'How to get help with YourParties, report a party or photo, and delete your account.',
  alternates: { canonical: '/support' },
}

// The support URL given to the App Store and Play listings (docs/store/listing.md).
// support@ is the address the app's Account → Email support opens
// (mobile/app/account.tsx). The report link is the guest page's own
// (src/app/p/[slug]/page.tsx); account deletion is /account/delete.
export default function SupportPage() {
  return (
    <main className="shell">
      <header className="page-head">
        <BackHome />
        <h1>Support</h1>
        <p className="muted">
          Stuck, or something isn&rsquo;t right? Here&rsquo;s how to reach us.
        </p>
      </header>

      <div className="prose">
        <h2>Get help</h2>
        <p>
          Email <a href="mailto:support@yourparties.com">support@yourparties.com</a>. Guests never
          need an account, so you don&rsquo;t need one to ask us anything.
        </p>
        <p>
          Please include the party&rsquo;s guest link (the one you share with guests) and what you
          expected to happen. Never send us your private host link: we don&rsquo;t need it, and
          anyone who has it can change the party.
        </p>

        <h2>Report a party or photo</h2>
        <p>
          Every party page has a &ldquo;Report this party&rdquo; link at the bottom, and each photo
          on a party&rsquo;s photo wall can be reported too. Hosts can also report a guest or a
          photo from the Guests tab in the app.
        </p>

        <h2 id="delete">Delete your account</h2>
        <p>
          Go to <Link href="/account/delete">account deletion</Link> on the web, or in the app
          open Account, then Delete account. For safety you need to have signed in within the
          last 10 minutes.
        </p>
        <p>It happens straight away and can&rsquo;t be undone. It deletes:</p>
        <ul>
          <li>your account, its email address, and any Google or Apple sign-in linked to it;</li>
          <li>your sign-ins on every device, and the phones registered for notifications;</li>
          <li>
            every party saved to the account, with everything guests added to it: replies, who&rsquo;s
            bringing what, songs and photos (photo files stop being served within a few minutes).
          </li>
        </ul>
        <p>We keep only:</p>
        <ul>
          <li>
            anonymous usage counts (for example &ldquo;a party was created&rdquo;), which hold no
            names, emails or anything anyone wrote;
          </li>
          <li>
            the do-not-email list, so an address that unsubscribed stays unsubscribed;
          </li>
          <li>
            reports someone made about a party, with the party&rsquo;s link and title, for safety.
          </li>
        </ul>

        <h2 id="delete-data">Delete some data without deleting your account</h2>
        <p>
          A host can delete a party from its dashboard (Settings, then Delete this party), which
          removes it and everything guests added, or remove a single guest, reply, item, song or
          photo. Guests can remove what they claimed, their songs and their photos from the party page.
          A party made without an account is deleted the same way, from its dashboard.
        </p>

        <h2>More</h2>
        <ul>
          <li>
            <Link href="/privacy">Privacy policy</Link>
          </li>
          <li>
            <Link href="/terms">Terms</Link>
          </li>
          <li>
            <Link href="/trust">How we treat your guests</Link>
          </li>
        </ul>
      </div>
    </main>
  )
}
