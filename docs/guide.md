Product and engineering reference · 23 November 2026

# YourParties, *end to end*

One shareable party page that a host and their guests fill in together. This guide covers what the product is and why it exists, every screen on the web and in the app, how the website and the phone apps fit together, and what a developer needs to know to work on it.

Web: Next.js 16 on Vercel · Apps: Expo SDK 58 (iOS and Android), version 1.0.0 · Data: Supabase Postgres + Storage

## Contents

- [What it is](#what)
- [Purpose](#purpose)
- [Who uses it](#people)
- [Features](#features)
- [Web screens](#web-screens)
- [App screens](#app-screens)
- [How the web and the apps work together](#linking)
- [iOS and Android architecture](#mobile-arch)
- [System architecture](#system)
- [For developers](#dev)
- [Security model](#security)
- [Data model](#data)
- [Testing, deploys and monitoring](#ops)
- [Glossary](#glossary)

<a id="what"></a>

## 1. What it is

YourParties is a party page that the host and guests build together. A host makes a party in under a minute and gets one link. They drop that link in the group chat. Anyone who opens it can, without an app or an account:

- say whether they're coming (and tick any food needs, which only the host sees),
- claim something from the bring list, including part of an item ("I'll bring 6 of the 24 burgers"),
- add songs to the playlist,
- chip in towards costs through a Monzo, PayPal or Revolut link,
- vote on a date, if the host hasn't fixed one yet,
- and after the party, see the recap: who came, the playlist and a shared photo wall.

The host gets a private dashboard (on the web, or in the iOS and Android app) to see replies, manage the bring list, post updates, and tidy up. Host accounts are optional; they exist only so a host never loses their private link.

The product is UK-first: British English, pounds and UK occasions (BBQ, Birthday, House party, Dinner party, Bring a dish, Games night, Kids' party, Leaving do, Hen or stag, Christmas do, Bonfire night, or Custom). The occasion picks a starter bring list. The canonical address is `https://www.yourparties.com`.

<a id="purpose"></a>

## 2. Purpose

The whole build exists to answer one question: **does a guest who lands on someone's party go on to create their own?** That is the guest-to-host conversion rate, and it is the north-star metric.

Every guest page is therefore also the product's best advert. This shapes a lot of decisions:

- **Zero friction for guests.** No app, no login, nothing between tapping the link and replying.
- **Earn the ask.** A guest is invited to host their own only after a good moment: replying, claiming, or seeing the recap.
- **Clean numbers.** The host's own visits, bots and the demo party are excluded from the count of guest views, so the conversion rate isn't inflated. Recording these events is treated as core product code, not optional analytics.
- **Where hosts come from.** Every party created on the website records how its host found us: the link's campaign tag (`?utm_source=instagram`), or else the website that sent them (`google.com`), or "direct" when there's neither. Nothing is stored on the visitor's device, so there's no cookie banner. Tag every link you post so each channel gets its own row.
- **Repeat hosting.** "Host this again" copies a party at any time (and an opt-in email suggests it about a year later), and "Your turn next" lets a host pass the party on to a guest.

> [!NOTE]
> **Positioning**
>
> A group chat or a classic e-invite is the host broadcasting. A YourParties page is shaped by everyone: guests fill the bring list, the playlist and the photo wall.

<a id="people"></a>

## 3. Who uses it

#### Guests (most visitors)

Sent one link, usually in WhatsApp or iMessage, and open it on a phone. Web only, always. They're identified by a cookie the site sets on their first visit, never by an account.

#### Hosts

Anyone organising a get-together. They hold a secret host link and can optionally sign in (email link, Google or Apple) so their parties are saved to an account. They can use the web dashboard or the app.

#### Founders (admins)

A short list of email addresses can open `/admin`: the report queue (with takedown), the metrics table, and where new hosts came from.

#### AI assistants

An open, rate-capped API and an MCP server let an assistant create a party for its user and read one back. Documented in `public/llms.txt`.

### The life of a party

Host creates → Link shared → Replies, claims, songs → Reminder email the day before → The party → Recap and photo wall → Pass it on, or host again next year

<a id="features"></a>

## 4. Features

| Feature | What it does |
| --- | --- |
| RSVP | Going, maybe or can't go, with a name and optional email for reminders. Emails are confirmed per party before anything else is sent. |
| Bring list | Items with quantities; guests claim all or part. Quantities can never be over-claimed, even when two people tap at once. |
| Have we got enough? | Items can carry a rule like "1 for every 2 guests". When replies change, the host sees a suggested update and can apply it or keep the list as it is. |
| Food needs | Guests tick needs (vegetarian, nut allergy, halal and so on). Only the host sees them, and can add a matching item to the list with one tap. |
| Find the date | The host offers two to six dates; guests vote; the host picks one and shares an "It's on!" message. |
| Playlist | Guests add songs; the host can export to Spotify from the web. |
| Chip in | A total cost and a payment link; the page suggests a per-person amount, rounded up to the next 10p. |
| Announcements | Host updates shown on the page, optionally emailed to confirmed guests. |
| Recap and photos | After the party the page turns into a recap; guests can upload photos to a shared wall. |
| Pass it on | After the party, the host can invite guests to host the next one. The old page can show where the next party is. |
| Time zones | Each party keeps its own time zone; guests elsewhere see a note in their own time. |
| Safety | A public report form on every party, founder takedown, host can remove a guest, and a guest-name word filter. |
| Emails | Day-before reminders, day-after recaps and the opt-in "host again" email, sent by daily scheduled jobs. |
| Push | The party owner's phones get a notification when a guest replies, claims, adds a song or photo, or votes. |

<a id="web-screens"></a>

## 5. Web screens

Every page lives in `src/app/`. Guest pages and host dashboards are server-rendered and refresh themselves every four seconds while the tab is visible.

### Public and marketing

| Address | Screen |
| --- | --- |
| `/` | Landing page. The hero card and walkthrough come from a live example party that resets daily and follows the season (barbecue May to September, Christmas do 20 November to 24 December, housewarming otherwise). The only page with visitor counts (Vercel Web Analytics, no cookies), and it passes where the visitor came from on in the link (`?ref=`), to `/create` and through the live example. |
| `/trust` | "How we treat your guests": short promises, each backed by code. |
| `/privacy`, `/terms`, `/support` | Legal and help pages. |
| `/offline` | Shown by the installed web app when there's no connection. |

### Creating a party

| Address | Screen |
| --- | --- |
| `/create` | The create form: occasion, title, when (or "Not sure when? Let guests vote"), where, rough headcount, time zone. Also used to copy a party (`?from=`) and for "Your turn next" pickups. Sends where the host came from with the form: the landing page's `?ref=`, or worked out on the spot for someone who arrived here directly. |
| `/created/[hostToken]` | Success screen: the guest link to share and the private host link to keep, with an offer to save it to an account. |

### Guest

| Address | Screen |
| --- | --- |
| `/p/[slug]` | The guest page. Two columns on desktop, stacked below 900px. Left: the invitation card (cover, date, place) with the reply buttons or date vote inside it, then forward-the-invite and chip in. Right: host announcements, then tabs for Bring list, Playlist and Who's coming (that last tab only if the host leaves the guest list visible; the headcount always shows). After the party it becomes the recap with the photo wall. Never indexed by search engines. |
| `/p/[slug]/report` | Report a party or a photo to the founders. |
| `/p/[slug]/calendar.ics` | Add-to-calendar file. |
| `/email/confirm`, `/unsubscribe` | Confirm an email address, or unsubscribe for good. Both act only on a button press. |

### Behind the scenes (no screen)

| Address | Purpose |
| --- | --- |
| `/api/app/v1/*` | The phone app's API |
| `/api/v1/parties`, `/api/mcp` | The assistant channel: create a party (REST), or create and read one (MCP) |
| `/api/cron/emails`, `/api/cron/demo` | The daily jobs, locked with a secret |
| `/api/email/unsubscribe` | One-click unsubscribe from inside an email app |
| `/api/spotify/callback` | The end of "Export to Spotify" |
| `/api/apple/notifications` | Apple telling us someone revoked Sign in with Apple or deleted their Apple account |
| `/auth/oauth/[provider]/*` | Google and Apple sign-in |
| `/.well-known/*` | The files that let host links open the app |
| `/robots.txt`, `/sitemap.xml` | Tell search engines which pages to read: the six public pages are listed; the APIs, sign-in, email links, admin, account and `/created/` pages are off limits. Party pages are not blocked, so search engines can read their "don't list me" tag. |
| `/opengraph-image` | The picture shown when a link to the home page (or any page without its own) is shared. Party pages have their own invite picture. |

### Host

| Address | Screen |
| --- | --- |
| `/p/[slug]/host/[hostToken]` | Host dashboard opened with the secret link. Tabs: Overview (stats, enough card, find the date, pass it on, host again), Guests (replies, food needs, remove), Bring list (amounts, rules, icons), Settings (details, cover, chip in, privacy switches, Spotify export, delete). |
| `/p/[slug]/host` | The same dashboard for a signed-in owner, so the secret link never appears in the address bar. |
| `/parties` | My parties: every party saved to the account. |
| `/signin`, `/auth/verify` | Sign in by email link (confirmed with a button press), Google or Apple. |
| `/account/delete`, `/account/deleted` | Delete the account and all its parties. |
| `/admin` | Founders only: report queue, metrics, and "Where new hosts came from" (new parties over the last 30 days by campaign tag or website, with "from a party", app, assistant and direct as their own rows). Anyone else gets a "not found". |

<a id="app-screens"></a>

## 6. App screens

The app is for **hosts only**. Guests always use the website. Screens live in `mobile/app/` (file-based routing with expo-router).

| Screen | File | What it shows |
| --- | --- | --- |
| My parties | `index.tsx` | The account's parties plus any host links held on this phone. Pull to refresh. |
| Create | `create.tsx` | New party, or "host again" from an earlier one. |
| Share | `party/[slug]/created.tsx` | After creating: share the guest link. |
| Dashboard | `party/[slug]/index.tsx` | A segmented control for Overview, Guests, Bring list and Settings, matching the web dashboard. Removals have an Undo. |
| Sign in | `signin.tsx` | Email link, Google, and Apple (native on iOS). |
| Account | `account.tsx`, `account/delete.tsx` | Notifications switch, save the parties held on this phone to the account, email support, privacy and terms, sign out, delete account. |
| Link capture | `p/[slug]/host/[token].tsx`, `created/[token].tsx` | Not visible screens: they catch a host link opened on the phone, check it with the server, store it safely and move on to the dashboard. |
| Sign-in returns | `auth/app-verify.tsx`, `auth/app-complete.tsx` | Receive the end of an email-link or Google/Apple sign-in. |
| Unknown link | `+not-found.tsx` | A friendly dead end that never displays the address (it might be a secret host link). |

Spotify export isn't in the app; Settings has "Open on the web" for it.

<a id="linking"></a>

## 7. How the web and the apps work together

There is one backend: the Next.js website. The apps hold no database access and no secrets. They talk to the website's own API at `/api/app/v1/*`, and every change a host makes in the app runs exactly the same server code as the web dashboard. (Signing in has a few app-only routes, because a phone can't use the website's cookies.)

```mermaid
flowchart LR
  G[Guest's phone browser] -->|guest link /p/slug| W[yourparties.com<br/>Next.js on Vercel]
  H[Host on desktop browser] -->|host link or session| W
  A[iOS / Android app] -->|/api/app/v1 with headers| W
  W --> DB[(Supabase Postgres<br/>+ photo storage)]
  W --> R[(Upstash Redis<br/>rate limits)]
  W --> E[Resend email]
  W --> X[Expo push] --> A
```

### One account, web and app

A host can sign in three ways (email link, Google or Apple) and all three lead to the same account. That account is the same whether they sign in on the website or in the app. A party created on the desktop shows up in the app's My parties and the other way round. The website signs people in with a cookie; the app gets the same kind of session but keeps it in the phone's Keychain (iOS) or Keystore (Android) and sends it as a header.

### Host links open the app

When the app is installed, tapping a host link (`/p/…/host/…`) or a `/created/…` link opens the app instead of the browser. This uses Apple Universal Links and Android App Links, which the website proves it owns through two files: `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`. Guest links and the signed-in dashboard (`/p/…/host` with no token) always stay on the web.

The app checks each captured link with the server (`GET /parties/by-link`) and stores it only if it really opens that party. A held link keeps working even without signing in.

### Signing in from the app

- **Email link:** the app asks for a link, the email points to `/auth/app-verify`, which opens the app. The link only works on the phone that asked for it.
- **Google, and Apple on Android:** the app opens the website's normal sign-in in a system browser sheet. At the end the website sends the phone a short-lived single-use code at `/auth/app-complete`, which the app swaps for a session.
- **Apple on iOS:** the native Apple sign-in sheet, checked by the server.

> [!NOTE]
> **Why the returns are web addresses**
>
> Sign-in results come back only through verified https links, never the `yourparties://` scheme. Any app can claim a custom scheme, so a scheme return could hand a sign-in code to a fake app. One cost: on iPhones older than iOS 17.4 the browser-based buttons are hidden.

### Going the other way

Settings' "Open on the web" opens the web dashboard inside the phone's browser view, for features that only exist on the web (Spotify export). Push notifications go to the party owner's signed-in phones only, through Expo's push service: for a new reply or a changed answer, a claim, a song, a photo, or a guest's first date vote. The host's own clicks and the demo party never send one.

<a id="mobile-arch"></a>

## 8. iOS and Android architecture

One codebase in `mobile/` builds both apps. It is an Expo project (SDK 58, React Native 0.88, expo-router) with its own `package.json` and lockfile, kept out of the web build.

#### Shared

- Bundle ID and Play package: `com.yourparties.app`
- Publisher: CLICKSTART.TECH LIMITED (Apple team `JW6K5RXAPB`)
- Built and submitted with EAS; build numbers are EAS's, never set by hand
- Store version in `app.json`, kept equal to `mobile/package.json`

#### Where they differ

- **iOS:** native Apple sign-in; menus use the system action sheet; "Open on the web" uses the in-app Safari view
- **Android:** Apple sign-in goes through the web flow; menus with more than three choices use a custom bottom sheet (Android alerts can't hold more than three buttons), while yes/no questions stay as system alerts; "Open on the web" names the browser so the app doesn't catch its own link

### Inside the app

| Area | Files | Role |
| --- | --- | --- |
| Screens | `mobile/app/` | Routes, as listed in section 6. |
| Dashboard panels | `mobile/src/dashboard/` | Overview, Guests, BringList, Settings, and the large-text layout rules. |
| API client | `api.ts`, `capability.ts` | Sends the held host link and the session together; drops an expired session and retries with the link alone. |
| Session | `session.tsx`, `auth.ts`, `pkce.ts` | Sign-in flows, the device-bound verifier, expiry handling. |
| Secure storage | `secure.ts` | Session and held host links in Keychain/Keystore; wipes everything on a fresh install. |
| Links | `links.ts`, `LinkCapture.tsx` | Recognising and checking host links. |
| Feedback | `feedback.tsx` | Status and error toasts, Undo for removals, screen-reader announcements. |
| Interaction | `tappable.tsx`, `sheet.tsx`, `haptics.ts` | Press feedback, spring-driven bottom sheets (Reanimated + Gesture Handler), haptics. |
| Push | `push.ts` | Asks permission only from the Account switch; re-registers the phone after each sign-in. |

### Code shared with the website

The app may import only nine pure files from `src/lib`: `limits.ts`, `item-icons.ts`, `templates.ts`, `motion.ts`, `undo-queue.ts`, `dietary.ts`, `enough.ts`, `date-vote-text.ts` and `time-zones.ts`, plus type-only imports of `app-api-types.ts` and `types.ts`. A test keeps those files free of runtime imports. Nothing secret may go in `EXPO_PUBLIC_*`, because it's built into the app.

### Releases

- The server API only ever grows; old app builds stay in the wild. `GET /config` returns a minimum app version for the rare case that can't be avoided.
- Android builds go to the Play internal track as drafts and are promoted by hand.
- Adding native modules changes the app's native fingerprint and needs a new store build.
- Store answers and listing copy live in `docs/store/`.

<a id="system"></a>

## 9. System architecture

| Piece | Used for |
| --- | --- |
| Next.js 16 + React 19 | Website and all server code: pages, Server Actions (web writes), route handlers (app API, crons, assistant API) |
| Supabase | Postgres database and two public storage buckets (covers, photos). Reached only from the server. |
| Upstash Redis | Rate limits across server instances. Required in production; the build fails without it. |
| Resend | All email: guest confirmations, reminders, recaps, announcements, host sign-in links. |
| Sentry | Server-side errors (with all secrets scrubbed) and one cron monitor. |
| Vercel | Hosting, four daily scheduled jobs, and the landing page's visitor counts (Web Analytics: no cookies, home page only; a test fails if it's added anywhere else). |
| Expo / EAS | App builds, store submission, push delivery. |
| Cloudflare Turnstile | A CAPTCHA shown only to someone creating lots of parties quickly. |
| Google Search Console | Shows which pages Google lists and what people searched for. The domain is verified by a DNS record in Vercel (keep it); the sitemap was submitted on 23 November 2026. |
| sharp | Re-encodes every uploaded image (strips GPS data) and makes smaller versions. |

### Daily jobs (Vercel Cron, times in UTC)

| Time | Job |
| --- | --- |
| 04:00 | Reset the live example party (`/api/cron/demo`) |
| 12:00 | Recap emails for parties 12 to 37 hours ago |
| 14:00 | "Host again" emails, 335 days after a party |
| 17:00 | Reminder emails for parties 15 to 40 hours ahead |

The jobs don't retry on their own. If one reports unreached parties, run it again the same day.

<a id="dev"></a>

## 10. For developers

> [!TIP]
> **Start here**
>
> `CLAUDE.md` in the repo root is the deep reference: every rule below is spelled out there with the reasoning. `PRODUCT.md` covers users and principles; specs and design reviews are in `docs/plans/`.

### Getting set up

Needs Node 24 (see `.nvmrc`) and Docker for the local database.

```
cp .env.example .env.local
npx supabase start          # local Postgres, runs every migration
npx supabase status         # copy the URL and keys into .env.local
npm install
npm run dev                 # http://localhost:3000

# If .env.local has a real RESEND_API_KEY, dev really sends email. To print instead:
RESEND_API_KEY= npm run dev
```

Optional extras stay switched off until their settings are filled in `.env.local` (each is described in `.env.example`): Google and Apple sign-in, Spotify export, and the app-link files (`APPLE_*` / `ANDROID_*`). The landing page's example party needs `NEXT_PUBLIC_DEMO_SLUG` and one run of `scripts/seed-demo.mjs`.

#### Everyday commands

```
npm test                    # unit + integration tests (Vitest)
npx vitest run -t 'overclaim'
npm run typecheck
npm run build && npm run check:secret-leak
node --env-file=.env.local scripts/seed-party.mjs [slug]   # demo party
node --env-file=.env.local scripts/inspect.mjs <slug>      # a party's funnel events
node scripts/send-reminders.mjs [--recap|--host-again]     # run an email batch locally
```

#### The app

```
cd mobile
npm install
eas build --profile development   # once: a dev build (native modules mean Expo Go won't do)
EXPO_PUBLIC_SITE_URL=http://192.168.x.x:3000 npm start   # your computer's address on the Wi-Fi
npm run typecheck
npm test                          # jest-expo
```

> [!WARNING]
> **Point the app at your machine**
>
> Without `EXPO_PUBLIC_SITE_URL` the app talks to the live site. A phone can't reach `localhost` or `127.0.0.1` on your computer, so use its Wi-Fi address.

### Where things live

| Folder | Contents |
| --- | --- |
| `src/app/` | Pages (Server Components that load data) and route handlers under `api/` |
| `src/actions/` | Every web write, as Server Actions, grouped by area: claims, rsvp, songs, host, create-party, account, reports, admin… |
| `src/lib/` | Server helpers (party lookup, identity, email, storage, rate limits) and a set of pure modules the browser, the app and tests share |
| `src/lib/ops/` | The host operations. Each is written once and reached by two thin adapters: the web's Server Action and the app's API route |
| `src/components/` | React components; the guest page is wrapped by `GuestBoard`, the host dashboard is `HostAdmin` |
| `supabase/migrations/` | Schema, database functions and storage, `0001` to `0043` (no `0036`) |
| `mobile/` | The Expo app |
| `test/unit`, `test/integration` | Pure tests, and tests against the real local database |
| `scripts/` | Seeding, inspection, the email runner, image backfill, app icon generation |

### Patterns to follow

- **New host write:** add an op in `src/lib/ops/host.ts`, then one line in the web action (`runHostAction`) and one app route (`hostOpRoute`). Never put logic in the action itself.
- **New guest write:** go through `resolveGuestWrite`, which finds the party from the slug, reads the guest cookie and checks the guest hasn't been removed.
- **Input:** parse with the zod schemas in `validation.ts`; build text fields with `text()` / `requiredText()`.
- **Errors:** report through `reportError`; return a readable sentence to the user, never a database message.
- **New funnel event:** add it to `EventName` in `events.ts` and to the database's allowed list in a new migration.
- **New email:** send through `sendGuestEmail`, record it in `email_sends` before sending, finish with `settleClaim`.
- **Migrations:** only additive. Old code keeps running against the new schema while the new code builds. Renames and drops take two releases.
- **Accessibility:** focus never drops to the top of the page; use `aria-disabled` rather than `disabled` on a busy control that might hold focus; every hover style sits inside `@media (hover: hover)` and every control has a press state. Tests check the CSS.
- **App API:** only grows. Never read a cookie there; a test fails if you do.

<a id="security"></a>

## 11. Security model

> [!WARNING]
> **The rule that holds everything up**
>
> The browser never holds a database client that can write. Every read happens in a Server Component and every write in a Server Action or route handler, using a server-only secret key. Importing that module into browser code is a build error.

Because the secret key bypasses database row security, permission is checked in one place: every action works out the party from the link in the URL and limits every query to that party. It never trusts a party id sent by the browser or app. This blocks one party's guest from touching another party's data. Row security is still switched on with no rules, so a leaked public key can read nothing.

### The three secrets (no passwords anywhere)

| Secret | Where it lives | What it unlocks |
| --- | --- | --- |
| Guest slug | The shareable URL `/p/[slug]` | Viewing and joining the party. Hard to guess, but not secret. |
| Host token | `/p/[slug]/host/[token]` | Full control of the party. 256 random bits. Never appears on a guest-facing page, in its HTML or in its preview image. |
| Guest token | An httpOnly cookie `yp_g_<slug>` | Owning your own reply, claims, songs and photos. |

A signed-in session counts as host access too, but only for parties that account owns. Sign-in links and sessions are stored hashed. Error reports sent to Sentry are scrubbed of links, cookies and tokens.

### Abuse limits

Every public action is rate-limited per network address (IPv6 grouped by /64). Limits that would send email fail closed in production if Redis is down. Uploads are size-checked, type-sniffed, and re-encoded before storage. Payment links are allowed only for monzo.me, paypal.me and revolut.me.

<a id="data"></a>

## 12. Data model

| Table | Holds |
| --- | --- |
| `parties` | The party: title, time, place, time zone, tokens, owner, privacy switches, chip-in total, pass-on state |
| `items`, `claims` | Bring list and who's bringing what. "Remaining" is always calculated, never stored. |
| `rsvps` | Replies, emails and their confirmation state, food needs (host-only) |
| `songs`, `photos` | Playlist and photo wall |
| `announcements` | Host updates |
| `date_options`, `date_votes` | Find the date |
| `hosts`, `host_sessions`, `host_login_tokens`, `host_identities` | Optional accounts and Google/Apple links |
| `app_handoffs`, `host_devices`, `push_tickets` | App sign-in codes and push notifications |
| `events` | Funnel history. Append-only and kept even when a party is deleted. |
| `email_sends`, `email_suppressions` | The log of reminders, recaps, announcements and host-again emails (confirmations and sign-in links aren't logged there); the permanent unsubscribe list |
| `reports`, `party_guest_blocks` | Safety: reports with a snapshot of the party, and removed guests |

- Every child table carries `party_id` so every query can be limited to one party.
- Claiming is done by database functions that lock the item row, so two people can't over-claim at the same moment.
- Money is whole pence from start to finish.
- Deleting a party removes its stored files first, then the rows.

<a id="ops"></a>

## 13. Testing, deploys and monitoring

### Tests

- **Unit** (`test/unit/`): no network or database. Also reads source files to enforce rules, such as CSS contrast and press states, the app API never touching cookies, and shared app modules staying import-free.
- **Integration** (`test/integration/`): runs against the real local Supabase, no fakes. Skips itself if no keys are set, except in CI, where that's a failure.
- **App**: jest-expo tests in `mobile/__tests__/`.

Local test data builds up quickly and can make integration tests flaky. Resetting the local database is the fix.

### Getting code live

1. Open a pull request into `main`. Direct pushes and force-pushes are blocked.
2. CI runs type checks, unit tests, the full suite against a fresh database, a production build and the secret-leak check. Security scans run too.
3. On merge, `deploy.yml` checks the PR already passed CI with exactly this code (otherwise runs it), applies database migrations to production, then triggers the Vercel deploy. A failed migration leaves the old code live.

App changes are checked separately by `mobile.yml`, which never blocks a web deploy.

### Monitoring

Server errors go to Sentry, rate-limited so an outage can't use up the quota. One cron monitor watches the reminder job. A daily health check confirms the home page loads and the cron endpoint refuses strangers.

<a id="glossary"></a>

## 14. Glossary

| Term | Meaning |
| --- | --- |
| **Slug** | The short random code in a guest link. |
| **Host link / host token** | The private link that gives full control of a party. |
| **Conversion** | A guest of one party going on to create their own. |
| **Remix / host again** | Creating a new party from an old one's name and bring list. |
| **Pass it on / Your turn next** | After a party, the host invites a guest to host the next one. |
| **Op** | One host operation, written once and used by both the web and the app. |
| **Assistant channel** | The open API and MCP server that AI assistants use to create parties. |
| **Source / ref** | Where a new host came from: a campaign tag or the referring website, recorded when they create a party. |
| **Demo party** | The live example on the landing page, reset every morning. |
| **Universal Links / App Links** | Apple's and Google's ways of opening a web address in an installed app. |
