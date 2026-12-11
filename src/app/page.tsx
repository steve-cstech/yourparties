import Link from 'next/link'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { formatWhen } from '@/lib/datetime'
import { DEMO_SLUG } from '@/lib/demo'
import {
  DEMO_RSVPS,
  DEMO_SETS,
  DEMO_SONGS,
  demoPictureRows,
  demoOccasion,
  demoSetFor,
  demoSetInSeason,
} from '@/lib/demo-seed'
import { coverImgProps } from '@/lib/image-variants'
import { getPartyPublic } from '@/lib/parties'
import { ItemIcon } from '@/components/icons'
import { HowItWorks } from '@/components/HowItWorks'
import { InviteMedia } from '@/components/InviteMedia'
import { LandingStickyCta } from '@/components/LandingStickyCta'
import type { TemplateKey } from '@/lib/types'
import { Logo } from '@/components/Logo'
import { Analytics } from '@vercel/analytics/next'
import { PageSpeed } from '@/components/PageSpeed'
import { CreateLinkSource } from '@/components/CreateLinkSource'
import { ScrollToHow } from '@/components/ScrollToHow'
import { storeLinks } from '@/lib/store-links'

// The hero reads the demo party's title and cover, so the page can't be baked at
// build time (a Supabase blip during the build would freeze the fallback copy in
// until the next deploy). Revalidate rather than force-dynamic: the landing is the
// most-hit page and the demo party changes rarely.
export const revalidate = 300

export const metadata: Metadata = {
  title: 'YourParties · throw a party together',
  description:
    'One shareable link. Guests RSVP, claim what to bring and build the playlist. No account needed.',
  openGraph: {
    title: 'YourParties · throw a party together',
    description: 'One link. Everyone pitches in.',
    type: 'website',
  },
  // The image is src/app/opengraph-image.tsx (Next adds og:image and twitter:image).
  alternates: { canonical: '/' },
}

const DAY_MS = 24 * 60 * 60 * 1000

// What the page does beyond invite, claim and reply: the things the hero and the
// walkthrough don't already say. Each line is a real feature — check it against the
// code before changing it (and /trust's promises for the last one). Beside each, a
// small piece of the page it describes, in that page's own words (the bring-list
// rows, the date vote's options, the chip-in button, the host's food-needs card):
// pictures, so aria-hidden, and nothing in them is a control.
function facts(startsAt: string): { title: string; body: ReactNode; sample?: ReactNode }[] {
  const day = (offset: number) =>
    (formatWhen(new Date(new Date(startsAt).getTime() + offset * DAY_MS).toISOString()) ?? '').split(',')[0]
  return [
    {
      title: 'Claims that add up',
      body: 'Say how many of each thing you need, so you get four salads and exactly one cake. The list suggests more as more people say yes, and guests can tell you about a diet or an allergy that only you see.',
      sample: (
        <>
          <div className="mock__row">
            <span className="item__icon">
              <ItemIcon name="Salad" className="mock__row-icon" />
            </span>
            <span className="mock__row-text">
              <strong>Salad</strong>
              <small>Sam is bringing 2, Jordan</small>
            </span>
            <small className="fact__left">1 more needed</small>
          </div>
          <div className="mock__row">
            <span className="item__icon">
              <ItemIcon name="Cake" className="mock__row-icon" />
            </span>
            <span className="mock__row-text">
              <strong>Cake</strong>
              <small>Priya</small>
            </span>
            <small className="fact__left mock__row-done">All sorted ✓</small>
          </div>
        </>
      ),
    },
    {
      title: 'Find the date',
      body: 'Not sure when? Offer two to six dates. Guests tick every one that works, and you pick.',
      sample: (
        <div className="fact__dates">
          <span className="fact__date fact__date--on">
            <strong>{day(0)}</strong>
            <small>5 votes</small>
          </span>
          <span className="fact__date">
            <strong>{day(1)}</strong>
            <small>2 votes</small>
          </span>
          <span className="fact__date">
            <strong>{day(7)}</strong>
            <small>4 votes</small>
          </span>
        </div>
      ),
    },
    {
      title: 'Chip in',
      body: 'Splitting the cost? Add the total and guests see their share, with a link to your Monzo, PayPal or Revolut. Always optional.',
      sample: (
        <div className="fact__chip">
          <span className="fact__pill">Chip in<span className="sep">·</span>£8 each</span>
          <small>£48 across 6 people</small>
        </div>
      ),
    },
  ]
}

// The demo party's title, cover, date and place, if configured and reachable. Never
// let a DB hiccup take the landing page down — fall back to the static copy.
async function demoParty(): Promise<{
  title: string
  cover: string | null
  startsAt: string | null
  place: string | null
  templateKey: TemplateKey | null
} | null> {
  if (!DEMO_SLUG) return null
  try {
    const p = await getPartyPublic(DEMO_SLUG)
    return p
      ? {
          title: p.title,
          cover: p.cover_image_url,
          startsAt: p.starts_at,
          place: p.location_text,
          templateKey: p.template_key,
        }
      : null
  } catch {
    return null
  }
}

// The example party's date on the hero card and in the walkthrough. It is the live
// example's own date while that is still ahead, so the pictures match the party
// "See a live example" opens; otherwise a Saturday about two weeks out, so a fixed
// date never goes stale on the page. Dates are formatted here on the server
// (datetime.ts: never re-derived in the browser); the page revalidates every 5
// minutes, so the fallback moves along with it.
function exampleStart(startsAt: string | null | undefined, now: Date): string {
  if (startsAt && new Date(startsAt).getTime() > now.getTime()) return startsAt
  // The first Saturday at least ten days out, 18:00 UTC (an evening in the UK).
  const later = new Date(now.getTime() + 10 * DAY_MS)
  later.setUTCDate(later.getUTCDate() + ((6 - later.getUTCDay() + 7) % 7))
  later.setUTCHours(18, 0, 0, 0)
  return later.toISOString()
}

// The visitor's own party on the closing band: a Saturday about three weeks out,
// 19:00 UTC, so it always reads as "yours, coming up" and never clashes with the
// example's date.
function yourPartyStart(now: Date): string {
  const later = new Date(now.getTime() + 17 * DAY_MS)
  later.setUTCDate(later.getUTCDate() + ((6 - later.getUTCDay() + 7) % 7))
  later.setUTCHours(19, 0, 0, 0)
  return later.toISOString()
}

// The occasion of that blank invitation: one the hero doesn't show, so the page
// ends on a fourth kind of party (a kids' party first: the hosts the hero's
// "BBQs, birthdays and Christmas dos" leaves out).
const YOUR_PARTY_OCCASIONS: TemplateKey[] = ['kids_party', 'leaving_do', 'games_night']

// The example's headcount, as its page shows it: the seeded replies that are going
// (demo-seed.ts). The walkthrough's "Who's coming" tab carries it.
const EXAMPLE_GOING = DEMO_RSVPS.filter((r) => r.status === 'yes').reduce((n, r) => n + r.party_size, 0)
// The walkthrough's picture is the page just after Priya taps "Going": if she isn't
// already among the seeded yeses, her reply adds her to the count.
const PRIYA: { status: string; party_size: number } | undefined = DEMO_RSVPS.find((r) => r.guest_name === 'Priya')
const PICTURE_GOING = EXAMPLE_GOING + (PRIYA && PRIYA.status !== 'yes' ? PRIYA.party_size : 0)

// The party on the hero's front card. It is NOT the live example: that one is the
// walkthrough's picture a scroll below, and showing the same invitation twice read
// as a repeat (Steve, 2026-11-23). A birthday, so it is right in any month, and the
// hero no longer waits on the example's seasonal reset. The point of the card is
// unchanged: the page is filled in by everyone, not the host. The numbers add up
// (2 + 1 + 4 going; two of four bottles claimed).
const HERO_PARTY = {
  templateKey: 'birthday',
  title: 'Ellie’s 30th',
  daysAfter: 7, // the Saturday after the example's
  going: { count: 7, names: 'Tom +1, Aisha, Ben +3' },
  items: [
    { name: 'Prosecco', by: 'Tom is bringing 2', left: 2 },
    { name: 'Birthday cake', by: 'Aisha', left: 0 },
  ],
} as const satisfies {
  templateKey: TemplateKey
  title: string
  daysAfter: number
  going: { count: number; names: string }
  items: readonly { name: string; by: string; left: number }[]
}

// The third card of the hand, beside the live example behind the front card: the
// first of these that isn't the example's own occasion. It sits on the left, where
// the right-hand card overlaps its title, so the titles are short.
const OTHER_CARDS: { templateKey: TemplateKey; title: string }[] = [
  { templateKey: 'house_party', title: 'Jo’s new flat' },
  { templateKey: 'games_night', title: 'Games night' },
]

export default async function Home() {
  // Link to the live-example party only when it actually exists — a configured
  // slug whose party was deleted must not send people to a 404. Without one, the
  // walkthrough is the next best way to FEEL the guest experience.
  const demo = await demoParty()
  const exampleHref = demo && DEMO_SLUG ? `/p/${DEMO_SLUG}` : null
  const now = new Date()
  const startsAt = exampleStart(demo?.startsAt, now)
  // The example's words, bring list and claims. Normally the live example's own,
  // with the seeded set it carries (by its template). With no live example, or one
  // still wearing last season's set because the daily reset hasn't run since the
  // season turned (demoSetInSeason), the set that suits the date, so the page never
  // leads with a rooftop barbecue in December. The link still opens the live example.
  const inSeason = demo ? demoSetInSeason({ templateKey: demo.templateKey, title: demo.title }, new Date(startsAt)) : null
  const stored = inSeason ? null : demo
  const set = inSeason ?? (stored ? demoSetFor(stored.templateKey) : DEMO_SETS[demoOccasion(new Date(startsAt))])
  const templateKey: TemplateKey = stored ? (stored.templateKey ?? 'bbq') : set.party.template_key
  const inviteTitle = stored?.title ?? set.party.title
  const partyWhen = formatWhen(startsAt) ?? ''
  const partyWhere = stored?.place || set.party.location_text
  // The hand: the birthday in front; behind it the live example (the party "See a
  // live example" opens, and the walkthrough's picture) and one other occasion. All
  // three fall on Saturdays, a week apart.
  const daysOn = (n: number) => new Date(new Date(startsAt).getTime() + n * DAY_MS).toISOString()
  const other = OTHER_CARDS.find((c) => c.templateKey !== templateKey) ?? OTHER_CARDS[0]
  const shown = new Set<TemplateKey>([HERO_PARTY.templateKey, templateKey, other.templateKey])
  const yourOccasion = YOUR_PARTY_OCCASIONS.find((k) => !shown.has(k)) ?? 'kids_party'
  // The example's cover photo, if it has one (Supabase storage URL: not in
  // next/image's remote allow-list, so a plain <img> with the cover's own smaller
  // copies). It rides on the example's card in the hero's hand and on the walkthrough's
  // picture, which loads when reached.
  const heroCover = demo?.cover ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img {...coverImgProps(demo.cover, 'hero')} alt="" fetchPriority="high" />
  ) : null
  const mockCover = demo?.cover ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img {...coverImgProps(demo.cover, 'hero')} alt="" loading="lazy" />
  ) : null

  // The app is for hosts; guests never need it (the hero's "No app to install").
  // Each badge shows only once its store link is set (APP_STORE_URL_*), so the
  // App Store one appears with no code change when Apple's listing exists.
  const stores = storeLinks()

  return (
    <main className="landing">
      {/* Carries where this visitor came from to /create and the live example (?ref=). Stores nothing. */}
      <CreateLinkSource demoPath={exampleHref} />
      {/* Cookieless visit counts, on this page only (landing-analytics.test.ts; /privacy). */}
      <Analytics />
      {/* Cookieless page-load timings, here and on /create only (same test; /privacy). */}
      <PageSpeed />
      <header className="hero">
        <nav className="nav nav--hero">
          <Logo />
          <div className="nav__links">
            <ScrollToHow className="nav__anchor nav__button" />
            <Link href="/parties" className="nav__anchor">My parties</Link>
            <Link href="/create" className="nav__cta">Create a party</Link>
          </div>
        </nav>

        <div className="hero__inner">
          <div className="hero__copy">
            <h1 className="rise">
              Throw a party,
              <br /> <em className="accent">together.</em>
            </h1>
            <p className="hero__sub rise rise-1">
              One link your guests open to RSVP, claim what to bring and add to the playlist. For
              BBQs, birthdays and Christmas dos.
            </p>
            <div id="hero-cta" className="hero__cta rise rise-2">
              <Link href="/create" className="btn btn-lg btn-primary">Create a party for free</Link>
              {exampleHref ? (
                <a href={exampleHref} className="hero__more">See a live example →</a>
              ) : (
                <a href="#how" className="hero__more">See how it works →</a>
              )}
            </div>
            <p className="hero__facts rise rise-3">No app to install<span className="sep">·</span>No account needed</p>
          </div>

          {/* The product is the picture: invitations as guests see them, drawn with
              the guest page's own cover band and calendar tile (InviteMedia). In
              front, a birthday with its guests' replies and claims; behind it, the
              live example and one other occasion. Decorative — the copy says it all — so
              aria-hidden, and nothing in it looks like a control to tap. */}
          <div className="hero__stack" aria-hidden>
            <div className="invite hero-card hero-card--back hero-card--left">
              <InviteMedia templateKey={other.templateKey} startsAt={daysOn(14)} photo={null} />
              <div className="invite__body">
                <p className="invite__title">{other.title}</p>
              </div>
            </div>
            {/* The live example, on the right where its whole title shows. */}
            <div className="invite hero-card hero-card--back hero-card--right">
              <InviteMedia templateKey={templateKey} startsAt={startsAt} photo={heroCover} />
              <div className="invite__body">
                <p className="invite__title">{inviteTitle}</p>
              </div>
            </div>
            <div className="invite hero-card hero-card--front">
              <InviteMedia templateKey={HERO_PARTY.templateKey} startsAt={daysOn(HERO_PARTY.daysAfter)} photo={null} />
              <div className="invite__body">
                <p className="invite__title">{HERO_PARTY.title}</p>
                <p className="hero-card__when">{formatWhen(daysOn(HERO_PARTY.daysAfter)) ?? ''}</p>
                <p className="hero-card__going">
                  <strong>{HERO_PARTY.going.count} going</strong><span className="sep">·</span>{HERO_PARTY.going.names}
                </p>
                <ul className="hero-card__items">
                  {HERO_PARTY.items.map((it) => (
                    <li key={it.name} className="mock__row">
                      <span className="item__icon">
                        <ItemIcon name={it.name} className="mock__row-icon" />
                      </span>
                      <span className="mock__row-text">
                        <strong>{it.name}</strong>
                        <small>{it.by}</small>
                      </span>
                      <small className={it.left ? 'hero-card__left' : 'hero-card__left mock__row-done'}>
                        {it.left ? `${it.left} more needed` : 'All sorted ✓'}
                      </small>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </header>

      <section id="how" className="how">
        <HowItWorks
          exampleHref={exampleHref}
          partyTitle={inviteTitle}
          partyWhen={partyWhen}
          partyWhere={partyWhere}
          templateKey={templateKey}
          cover={<InviteMedia templateKey={templateKey} startsAt={startsAt} photo={mockCover} />}
          items={demoPictureRows(set, 'Priya')}
          going={PICTURE_GOING}
          songs={DEMO_SONGS.length}
        />
      </section>

      <section className="facts" aria-labelledby="facts-title">
        <h2 id="facts-title" className="facts__title">The bits a group chat can&rsquo;t do.</h2>
        <ul className="facts__list">
          {facts(startsAt).map((f) => (
            <li key={f.title} className="fact">
              <h3>{f.title}</h3>
              <div className="fact__body">
                <p>{f.body}</p>
                {f.sample ? (
                  <div className="fact__sample" aria-hidden>
                    {f.sample}
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        {/* The promise to guests, as one quiet line rather than a sixth feature. */}
        <p className="facts__trust">
          No ads, no third-party trackers, and party pages stay out of search.{' '}
          <Link href="/trust">How we treat your guests</Link>
        </p>
      </section>

      <section id="cta-band" className="cta-band">
        <div className="cta-band__inner">
          {/* The page ends on the visitor's own invitation, still blank: the guest
              page's card in an occasion the hero didn't show. Decorative, so
              aria-hidden; the heading and button say it all. */}
          <div className="invite cta-card" aria-hidden>
            <InviteMedia templateKey={yourOccasion} startsAt={yourPartyStart(now)} photo={null} />
            <div className="invite__body">
              <p className="invite__title">Your party</p>
              <p className="cta-card__host">Hosted by you</p>
            </div>
          </div>
          <div className="cta-band__copy">
            <h2>Got something <em className="accent">coming up?</em></h2>
            <p>Make the page now, share it when you&rsquo;re ready. It costs nothing and takes about 30 seconds.</p>
          </div>
          <Link id="cta-band-btn" href="/create" className="btn btn-lg btn-light cta-band__btn">Create a party for free</Link>
        </div>
      </section>

      {stores.ios || stores.android ? (
        <section className="apps" aria-labelledby="apps-title">
          <h2 id="apps-title" className="apps__title">Rather host from your phone?</h2>
          <p className="apps__note">There&rsquo;s an app for hosts. Your guests never need it: they just open the link.</p>
          {/* The stores' own badge artwork, unaltered, as their guidelines ask. */}
          <div className="apps__badges">
            {stores.ios ? (
              <a href={stores.ios} className="apps__badge">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/badges/app-store.svg" width={120} height={40} alt="Download on the App Store" loading="lazy" />
              </a>
            ) : null}
            {stores.android ? (
              <a href={stores.android} className="apps__badge apps__badge--play">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/badges/google-play.png" width={155} height={60} alt="Get it on Google Play" loading="lazy" />
              </a>
            ) : null}
          </div>
          <p className="apps__legal">
            {[
              stores.ios ? 'App Store is a service mark of Apple Inc.' : null,
              stores.android ? 'Google Play and the Google Play logo are trademarks of Google LLC.' : null,
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
        </section>
      ) : null}

      <section className="apps" aria-labelledby="assistants-title">
        <h2 id="assistants-title" className="apps__title">Planning with an AI assistant?</h2>
        <p className="apps__note">
          YourParties works with Claude and other AI assistants: ask for the party and it sets up
          the page for you. <Link href="/assistants">See how &rarr;</Link>
        </p>
      </section>

      <LandingStickyCta start="hero-cta" end="cta-band" pause="how-preview-end" />
    </main>
  )
}
