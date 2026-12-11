import type { Metadata } from 'next'
import Link from 'next/link'
import { BackHome } from '@/components/Logo'

export const metadata: Metadata = {
  title: 'Privacy · YourParties',
  description:
    'What YourParties stores about hosts and guests, who can see it, how long it is kept, and how to have it deleted.',
  alternates: { canonical: '/privacy' },
}

// Drafted to describe what the code actually does. Update it whenever you change
// what is collected: the RSVP email field (rsvps.reminder_email), the photo wall
// (0006_photos.sql), the identity cookies (src/lib/identity.ts), the optional host
// accounts (0011_host_accounts.sql, src/lib/host-session.ts), Google/Apple sign-in and
// the name Apple shares (0015_social_signin.sql, src/lib/social-auth.ts), account deletion and
// the Apple revoke token (src/lib/host-account.ts, 0028_apple_revoke_token.sql), the
// host-again opt-in (parties.remind_next_year, 0023; runHostAgainBatch in
// src/lib/cron-emails.ts), the app's push notifications (host_devices, 0033;
// src/lib/push.ts), guests' food needs (rsvps.dietary, 0039; host-only through
// loadGuestData's host branch), date votes (date_options/date_votes, 0041; names
// stripped by hideVoters when the guest list is hidden), the emails' logo (one fixed
// image, EMAIL_MARK_URL in src/lib/email.ts, with nothing per recipient in its address;
// pinned by test/unit/email.test.ts),
// or the funnel events (src/lib/events.ts).
export default function PrivacyPage() {
  return (
    <main className="shell">
      <header className="page-head">
        <BackHome />
        <h1>Privacy</h1>
        <p className="muted">Last updated: 26 November 2026</p>
      </header>

      <div className="prose">
        <p>
          YourParties lets someone create a party page and share one link with their guests.
          Guests never need an account, and hosts can choose to sign in with an emailed link or
          with Google or Apple. There are no passwords. This page explains what we store, why,
          and how to get rid of it.
        </p>

        <h2>What we store</h2>
        <ul>
          <li>
            <strong>Party details</strong>: the title, date, location and description the host
            types in, plus any cover image they upload.
          </li>
          <li>
            <strong>What guests add</strong>: the name you type when you RSVP, claim an item or
            add a song, your RSVP status and party size, the songs you suggest, and any photos
            you upload to the party&rsquo;s photo wall.
          </li>
          <li>
            <strong>Date votes</strong>: when a host lets guests vote on the date, the dates
            you tick and the name you give with them. The host sees who ticked which date.
            Other guests see the totals, and see the names only if the host shows the guest
            list. You can untick your dates at any time.
          </li>
          <li>
            <strong>Optional food needs</strong>: when you reply, you can tick needs such as
            vegetarian, gluten-free, a nut allergy or no alcohol, so the host can plan the food.
            Only the host of that party sees them, with your name; other guests never do. See{' '}
            <a href="#food-needs">Food needs</a> below.
          </li>
          <li>
            <strong>An optional email address</strong>: only if you choose to enter one when you
            RSVP. We first send one email asking you to confirm the address,
            and send nothing else until you do. Once confirmed, we use it only for this party: a
            reminder before it, a link to the recap afterwards, and any updates the host posts.
            Every email has an unsubscribe link, and unsubscribing stops
            all of them, for every party. It is never shown to the host, to other guests, or to
            anyone else, and we do not use it for marketing.
          </li>
          <li>
            <strong>An optional host account</strong>: hosts can ask for an emailed sign-in
            link, or sign in with Google or Apple, so their parties stay findable under My
            parties. We store the email address (and, for Google or Apple, the account
            identifier they give us; for Apple, also the name Apple shares on your first sign-in,
            if you let it, and a token that lets us withdraw our access when you delete your
            account) for signing in, and for one more thing only if you ask
            for it: if you tick &ldquo;Remind me next year&rdquo; on a party&rsquo;s dashboard, we
            email that address once, about 11 months after the party, so you can host it again.
            Untick the box to stop it. The unsubscribe link in that email also works, but it
            stops every email to that address, including any about parties you&rsquo;re a
            guest at, permanently. Your guests&rsquo; email addresses are never copied to a new
            party, and we never email last year&rsquo;s guests. No passwords are stored, and
            sign-in links work once and expire after 20 minutes.
          </li>
          <li>
            <strong>App notifications</strong>: if you turn on notifications in the YourParties
            app, we keep your phone&rsquo;s notification address, linked to your sign-in on that
            phone. It&rsquo;s deleted when you sign out there or delete your account. A
            notification shows the guest&rsquo;s name and the party&rsquo;s title.
          </li>
          <li>
            <strong>Usage events</strong>: we record that a party page was viewed, an item was
            claimed, an RSVP was made and so on, so we can understand whether the product works.
            These records are tied to a random identifier, not to your name or email.
          </li>
          <li>
            <strong>Where new hosts come from</strong>: when you create a party on the website, we
            note the website or campaign link you came from (for example google.com), so we know
            how people find us. It is read in your browser and sent with the form; no cookie is
            set.
          </li>
          <li>
            <strong>Home page visits</strong>: our home page (and only that page) counts visits
            with Vercel Web Analytics, run by our hosting provider. It sets no cookies, does not
            follow you to other websites, and counts pages, the site that sent you, and your
            country, browser and device type, without identifying you.
          </li>
          <li>
            <strong>Page speed</strong>: our home page and the &ldquo;create a party&rdquo; page
            (and only those) measure how fast they load for you with Vercel Speed Insights, run by
            our hosting provider. It sets no cookies and sends load timings with the page address
            (with anything after a &ldquo;?&rdquo; removed), your browser and device type, and your
            country, without identifying you.
          </li>
          <li>
            <strong>The logo in our emails</strong>: our emails show the YourParties logo, loaded
            from our website. If your mail app loads images, our hosting provider&rsquo;s logs note
            that the logo was fetched, when, and from which internet address (often your mail
            app&rsquo;s, not yours), as for any web page. Every email loads the same image, with
            nothing in it that says who it was sent to. We don&rsquo;t match these fetches to the
            people we emailed or use them to track opens.
          </li>
        </ul>

        <h2>Cookies</h2>
        <p>
          We set a small number of strictly necessary cookies. They are not used for advertising
          and we do not use third-party analytics or tracking cookies.
        </p>
        <ul>
          <li>
            A per-party cookie containing a random identifier, so the page can show you which
            items and songs are yours and let you change or remove them. It contains no personal
            information and cannot be read by JavaScript.
          </li>
          <li>
            A cookie for hosts, so that returning to your own party page from your host link keeps
            you recognised as the host.
          </li>
          <li>
            A session cookie for hosts who have signed in, so My parties stays signed in on that
            device. It holds a random value, it cannot be read by JavaScript, it expires after 90
            days, and signing out removes it server-side.
          </li>
        </ul>

        <h2>Who can see what</h2>
        <p>
          Anyone with a party&rsquo;s share link can see that party page: the link is the
          permission. Treat it like an invitation: share it with your guests, not publicly.
          Names, claims, songs and photos on a party page are visible to everyone with that link.
          The host&rsquo;s private admin link is separate and is never shown on the guest page.
        </p>
        <p>
          Email addresses entered at RSVP are the exception: they are stored but never displayed
          to anyone, including the host. Food needs ticked at RSVP are shown to the host only,
          never to other guests.
        </p>

        <h2 id="next-party">Passing a party on</h2>
        <p>
          After a party, its host can pass it on: a guest can then start the next one from the
          party&rsquo;s page. The new party starts with the old one&rsquo;s name and bring-list,
          never its place, its guest list or anyone&rsquo;s email address. The new host gives their
          name, which guests of the new party see.
        </p>
        <p>
          If the new host leaves &ldquo;Show the last party&rsquo;s guests where the next one
          is&rdquo; ticked, the old party&rsquo;s page links to the new one, with its title, the
          new host&rsquo;s name and its date. Anyone with the old party&rsquo;s link can then open
          the new party&rsquo;s page, including where it is. That is what the tick box agrees to.
          The new host can switch it off in the new party&rsquo;s settings, and the old host can
          remove the link for good. No guest is ever emailed about the next party.
        </p>

        <h2 id="food-needs">Food needs</h2>
        <p>
          Some food needs say something about your health (an allergy) or your religious belief
          (halal, kosher), which the law treats as especially sensitive. So we store them only when
          you tick them, and ticking one is your explicit consent to share it with that
          party&rsquo;s host: that consent is what lets us keep them. Nothing is ticked for you.
        </p>
        <p>
          Only the host of that party sees them; other guests never do. The host can add a
          matching item to the bring list every guest sees (such as &ldquo;Vegetarian
          option&rdquo;); for an allergy, halal or kosher that item never shows how many of you
          ticked it. You can untick them at any
          time and save, which removes them. Replying &ldquo;can&rsquo;t go&rdquo; clears them, and
          they are deleted with your reply or the party. We never use them for anything else: not
          for other parties, not for statistics, not for marketing.
        </p>

        <h2>Who we share it with</h2>
        <p>We do not sell your information. We share it only with the services that run the product:</p>
        <ul>
          <li><strong>Supabase</strong>: database and file storage for everything above.</li>
          <li><strong>Vercel</strong>: hosting for the website itself, and the home page&rsquo;s visit counts, the page-speed timings of the home and create pages, and the logo our emails load.</li>
          <li>
            <strong>Resend</strong>: sends the confirmation, reminder, recap and host-update
            emails, if you gave us an address, host sign-in links, and the
            host-again reminder if you asked for it.
          </li>
          <li>
            <strong>Expo</strong>: delivers notifications to the YourParties app, builds the app for the stores,
            and delivers its updates. When the app opens it asks Expo whether there is one, sending the app&apos;s
            version and a random number made when it was installed, which isn&apos;t linked to you.
          </li>
          <li>
            <strong>Apple and Google</strong>: carry those notifications to your phone.
          </li>
          <li>
            <strong>Spotify</strong>: only if a host chooses to export their party playlist, and
            only after they authorise it.
          </li>
        </ul>

        <h2>How long we keep it</h2>
        <p>
          Party data stays until the party is deleted. A host can delete their party at any time
          from their host dashboard, which permanently removes the party page and everything on
          it: RSVPs (with any food needs), date votes, claims, songs, photos and any reminder email addresses. Anonymous usage
          events are kept afterwards so our overall statistics stay accurate; they contain no
          names, emails or free text. Reports about a party, with the party&rsquo;s link and
          title, are kept after the party is deleted, for safety. A report holds what the
          reporter wrote and their IP address; the address is kept only to spot one person filing
          many reports and is never shown in the review queue. A host account is kept until you delete it, which you can do
          yourself at any time from <Link href="/account/delete">Delete my account</Link> (linked
          from My parties). That permanently deletes the account, every party saved to it with
          everything on them, and any Google or Apple sign-in linked to it, and signs you out
          everywhere. If you signed in with Apple, we also ask Apple to withdraw our access. If you
          unsubscribe, we keep that address on a do-not-email list, with nothing else
          attached, so that we can keep honouring it. We also keep its plain form (without
          anything after a &ldquo;+&rdquo;, and for Gmail without dots), so that other spellings
          of the same inbox aren&rsquo;t emailed either. Email us from that address to be removed
          from the list.
        </p>

        <h2>Your rights</h2>
        <p>
          Under UK data protection law you can ask for a copy of your information, ask us to
          correct or delete it, or object to how we use it. The quickest route is usually the
          product itself: remove your own claims, songs and photos from the party page, ask the
          host to delete the party, or, as a host, delete your account and its parties. For
          anything else, email us at{' '}
          <a href="mailto:privacy@yourparties.com">privacy@yourparties.com</a> and we will respond
          within one month. You can also complain to the Information Commissioner&rsquo;s Office
          at <a href="https://ico.org.uk" rel="noopener noreferrer" target="_blank">ico.org.uk</a>.
        </p>

        <h2>Children</h2>
        <p>
          YourParties is not intended for children under 13, and we do not knowingly collect their
          information. If you believe a child has entered information here, email us and we will
          remove it.
        </p>

        <h2>Who we are</h2>
        <p>
          YourParties is operated by ClickStart.Tech Limited, 15 Coleridge Road, Diss, Norfolk,
          IP22 4PZ, registered with the Information Commissioner&rsquo;s Office under reference
          ZB977550. For any question about this policy, email{' '}
          <a href="mailto:privacy@yourparties.com">privacy@yourparties.com</a>.
        </p>
      </div>
    </main>
  )
}
