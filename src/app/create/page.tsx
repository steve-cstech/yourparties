import type { Metadata } from 'next'
import { BackHome } from '@/components/Logo'
import { CreatePartyForm } from '@/components/CreatePartyForm'
import { PageSpeed } from '@/components/PageSpeed'
import { normalizeSource } from '@/lib/host-source'
import { createPrefill } from '@/lib/parties'
import { getSignedInHost } from '@/lib/host-session'
import { clientIp } from '@/lib/rate-limit'
import { datesErrorMessage } from '@/lib/date-vote-text'
import { turnstileEnabled, turnstileSiteKey, captchaRequiredForIp } from '@/lib/turnstile'

export const metadata: Metadata = {
  title: 'Create a party · YourParties',
  description:
    'Make a free party page: set the date and place, add a bring list, then share one link. Guests reply and pitch in without an account.',
  alternates: { canonical: '/create' },
}

export default async function CreatePage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; via?: string; error?: string; ref?: string }>
}) {
  const sp = await searchParams

  // CAPTCHA only when the limiter already suspects this IP. Read-only peek, so simply
  // loading /create never counts toward anyone's budget.
  const captchaSiteKey =
    turnstileEnabled() && (await captchaRequiredForIp(await clientIp())) ? turnstileSiteKey() : null

  // Remix pre-fill: when a converting guest arrives from a party (?from=slug), seed
  // the form with that party's settings so they start from a remix, not a blank
  // page. A stranger gets the kind and its bring list only: no title (required, and
  // should be their own), no vibe or headcount (that party's crowd). The origin's
  // own host ("Host this again", the host-again email) also gets the title and place
  // back, and a guest picking up a party its host passed on ("Your turn next") gets
  // the title, never the place. createPrefill reads the same rules createParty does.
  const { defaults, via, passOn, startingList } = await createPrefill(sp.from, sp.via, await getSignedInHost())

  return (
    <main className="shell">
      {/* Cookieless page-load timings, query string cut (landing-analytics.test.ts; /privacy). */}
      <PageSpeed />
      <header className="page-head">
        <BackHome />
        <h1>Your turn to host.</h1>
        {passOn ? (
          <p className="muted">Picking up from {passOn.originTitle}. Make it yours, then share it with the group.</p>
        ) : (
          <p className="muted">Start simple. Add the details later.</p>
        )}
      </header>
      {sp.error === 'rate' ? (
        <p className="error" role="alert">You&rsquo;re creating parties very fast. Give it a minute and try again.</p>
      ) : sp.error === 'captcha' ? (
        <p className="error" role="alert">
          We couldn&rsquo;t verify that check. Please complete it and try again.
        </p>
      ) : sp.error === 'dates' ? (
        <p className="error" role="alert">{datesErrorMessage}</p>
      ) : sp.error ? (
        <p className="error" role="alert">Please check the form and try again.</p>
      ) : null}
      <CreatePartyForm
        from={sp.from}
        via={via}
        defaults={defaults}
        passOn={!!passOn}
        startingList={startingList}
        captchaSiteKey={captchaSiteKey}
        cameFrom={normalizeSource(sp.ref)}
        error={sp.error ?? null}
      />
    </main>
  )
}
