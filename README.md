# YourParties

**A party page that a host and their guests fill in together, from one shareable link with no sign-up.**

Live at **[www.yourparties.com](https://www.yourparties.com)**. The host app is on [Google Play](https://play.google.com/store/apps/details?id=com.yourparties.app), and the iOS version is in App Store review.

Designed, built and run by Steve Hartley, from June 2026 onwards.

---

## What it does

A host creates a party and shares one link, usually in a group chat. Guests open it on their phone with no account and no app. They can:

- reply
- claim something from the bring list (split-aware, so "3 bottles of wine" can be shared out and never over-claimed)
- add songs to the playlist
- vote on a date
- chip in towards costs

After the party, the page becomes a recap with photos, who came and the playlist.

Hosts manage everything from the web or the iOS and Android app. AI assistants can create parties too: see [Built for AI assistants](#built-for-ai-assistants).

The product exists to answer one question: **does a guest who lands on someone's party go on to host their own?** Every guest page is also the product's best advert, and the code measures that conversion carefully.

## Built for AI assistants

YourParties has a remote MCP server and a plain web API, so an AI assistant can set a party up for its user. The assistant makes the page, then hands the host a private host link first and an invite link to share. Two tools: `create_party` (title, occasion, date and time zone, place, host name, bring list and songs) and `get_party` (what's still needed on the bring list). A guide written for assistants is at [`public/llms.txt`](public/llms.txt).

**Try it:** in Claude, add a custom connector at `https://www.yourparties.com/api/mcp` with "No sign-in", then ask for a party. The steps are at [www.yourparties.com/assistants](https://www.yourparties.com/assistants).

<!-- DEMO CLIP: add the recording here once it exists (drag the file into a GitHub issue or PR comment to get a hosted link). -->

How it's built:

- **One party-making core.** The website form, the host app, the web API and the MCP server all create a party through the same function, `insertParty`, so a rule fixed in one place is fixed for all four. See `src/lib/create-party.ts`.
- **Strict input that names the bad field.** The assistant's input is a strict schema: an unknown field or an unreadable date is a clear error that says which one, never a quietly wrong party. See `apiCreatePartyInput` in `src/lib/validation.ts`.
- **Capped, not keyed, and checked before any write.** An assistant can't hold an API key or solve a CAPTCHA, so the control is limits per address and in total. They're checked after the input is validated and before anything is written. See `src/lib/agent-api.ts`.
- **The host link comes back with an instruction.** The response tells the assistant to give the private host link to its user first and never post it where guests can see it. That's an instruction the assistant is given, not something the server can enforce.
- **The read tool never returns guests' names.** `get_party` works from the party's items and the sums of claims, never from the guest-facing view that carries names.
- **No browser access.** There are no CORS headers and the REST route accepts JSON only, so a web page in someone's browser can't call it. See `src/app/api/mcp/route.ts` and `src/app/api/v1/parties/route.ts`.

## By the numbers

- About 85,000 lines of code across a Next.js web app, an Expo app for iOS and Android, and Postgres
- 47 database migrations
- About 1,800 automated tests. The database tests run against a real local Postgres with no mocked database client, including concurrency tests.
- Four daily scheduled jobs (three email batches and a reset of the live demo party), error monitoring, and a pipeline that migrates the database before each deploy

## Engineering decisions worth a look

**1. No logins for guests, without giving up security.** Access comes from unguessable links: a public guest link and a secret 256-bit host link, checked in constant time. The browser never holds a database client that can write. Every write runs on the server and works out which party it belongs to from the link, never from an ID the client sends. That single check is what blocks one party reaching into another's data. The database denies everything by default as a backstop, and CI fails the build if the server's secret key ever shows up in browser code. See `src/lib/parties.ts`, `src/lib/supabase-server.ts` and `supabase/migrations/0010_revoke_public_roles.sql`.

**2. A bring list that can't be over-claimed.** Claiming part of an item is a Postgres function that locks the row, so twenty guests claiming the last bottles at once can't take more than exist. Totals are worked out live, never stored as counters. Integration tests fire concurrent claims at a real database. See `supabase/migrations/0002_rpcs.sql` and `test/integration/`.

**3. Measuring one number honestly.** The guest-to-host conversion rate leaves out bots, the host viewing their own party, and the demo party. Credit for a conversion follows a deliberately stricter rule than the count it's divided by, so errors can only make the rate look worse, never better. A unit test checks that the two rules stay in step. See `src/lib/funnel.ts` and `src/actions/track.ts`.

**4. Email that respects people.** A guest's address is confirmed for each party before anything else is sent to it. Unsubscribing is one click and permanent. Every scheduled send is recorded before it goes out, so a job can safely run again without emailing anyone twice. Sending budgets are split so that abuse of one email type can't starve the others. See `src/lib/guest-mail.ts` and `src/lib/cron-emails.ts`.

**5. One set of host operations, two front ends.** Each host action is written once and used both by the website (through Server Actions) and by the phone app (through a JSON API). The app's API reads credentials from headers only, and a test fails if any of it touches a cookie. App sign-in is tied to the device that started it (PKCE-style), so an intercepted link is useless on another phone. See `src/lib/ops/` and `src/lib/app-api.ts`.

**6. Shipping safely, alone.** Every pull request runs type checks, the full test suite against a fresh database, a production build, a check that no secret key reaches the browser, and security scans. Merging runs the database migrations first and only then deploys. A failed migration leaves the old version live. Error reports go to Sentry with host links, cookies and tokens removed. See `.github/workflows/` and `src/lib/sentry-scrub.ts`.

## How it was built

I built YourParties with Claude Code as my pair programmer. I decided what to build, the architecture, the security model and each trade-off. I reviewed what was written and ran it in production. [CLAUDE.md](CLAUDE.md) is the working brief for that collaboration and the deepest reference to the system: the security rules, data conventions, abuse controls and the reasons behind them.

The product spec and design documents are in [`docs/plans/`](docs/plans/), and [`docs/guide.md`](docs/guide.md) is a full tour of the product.

This repository is a snapshot of the live code, published to show the work. The working repository, with its full history, is private.

## Licence

Copyright © 2026 Steve Hartley. All rights reserved. The code is public to read, but not licensed for reuse.

## Stack

- **Next.js 16** (App Router, Server Components + Server Actions), React 19, TypeScript
- **Supabase** (Postgres + Storage) — accessed **server-side only** via the secret key
- **Upstash Redis** — durable per-IP rate limits (required in production)
- **Resend** — guest email (confirmations, reminders, recaps, host updates) and host sign-in links
- **Sentry** — server-side errors and one Cron monitor
- **Vercel** — hosting and four daily crons (reminder, recap and host-again emails; the live example party's reset)
- **Expo** (SDK 58, expo-router, EAS) — the host app for iOS and Android, and push notifications to it. The app reaches the server only through `/api/app/v1/*`
- Optional host accounts (magic link, Google, Apple) that only exist to recover lost host links; abuse-gated Cloudflare Turnstile

## Architecture invariant

The browser never holds a write-capable Supabase client. All reads-for-render are in Server Components; all writes are in Server Actions using the server-only secret key. Every action re-derives `party_id` from the `guest_slug`/`host_token` (never from client input) — one audited choke point instead of token-aware RLS. RLS is still on with no policies, as defence in depth.

## Run locally

Prereqs: Node 24 (see `.nvmrc`), Docker (for local Supabase), the Supabase CLI via `npx`.

```bash
# 1. Start local Supabase (Postgres + applies migrations in supabase/migrations)
npx supabase start
npx supabase status            # copy API URL + keys into .env.local (see .env.example)

# 2. Install + run
npm install
npm run dev                    # http://localhost:3000
```

`.env.local` needs `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (server-only), and the `NEXT_PUBLIC_*` URL/publishable key. **Never** prefix the secret key with `NEXT_PUBLIC`. Everything else in [`.env.example`](.env.example) is optional locally and documented there.

### Scripts

```bash
npm test                   # unit + integration suite (Vitest); integration needs local Supabase up
npm run typecheck          # tsc --noEmit
npm run build              # production build
npm run check:secret-leak  # fails if the secret key appears in any client bundle (run after build)
# diagnostics (read SUPABASE_* from the env file):
node --env-file=.env.local scripts/seed-party.mjs [slug]  # seed a demo party directly in the DB
node --env-file=.env.local scripts/seed-demo.mjs [slug]   # create the landing page's live example party (does nothing if it exists)
node --env-file=.env.local scripts/inspect.mjs <slug>     # dump a party's attribution + funnel events
node scripts/send-reminders.mjs [--recap|--host-again]    # run a daily email batch locally (needs `npm run dev`)
node --env-file=.env.local scripts/backfill-image-variants.mjs [--apply]  # give older covers their smaller copies (dry run unless --apply)
node --env-file=.env.local scripts/load-test.mjs [slug] --concurrency 500 --stagger 2000  # load gate (needs `npm start`)
node scripts/app-icons.mjs                                # regenerate the app's icons from src/app/icon.svg
```

If `.env.local` holds a real `RESEND_API_KEY`, `npm run dev` really sends email; start it with `RESEND_API_KEY= npm run dev` to print emails instead.

### The host app

The app in [`mobile/`](mobile/) is a separate npm project with its own lockfile, excluded from the web build and from Vercel. It needs a development build (`eas build --profile development`; it uses native modules, so Expo Go won't do).

**Point it at your machine:** without `EXPO_PUBLIC_SITE_URL` the app talks to the live site (`mobile/src/config.ts`). A phone can't reach `localhost` or `127.0.0.1` on your computer, so use its Wi-Fi address, e.g. `EXPO_PUBLIC_SITE_URL=http://192.168.x.x:3000 npm start`.

```bash
cd mobile
npm install
npm start                  # expo start
npm run typecheck
npm test                   # jest-expo
```

It may bundle only a short list of pure modules from `src/lib` (see CLAUDE.md, "mobile/"), and nothing secret may go in `EXPO_PUBLIC_*`. Store builds and submission go through EAS.

## Tests

`npm test` runs [Vitest](https://vitest.dev):

- **Unit** (`test/unit/`, no I/O): payment-URL allowlist, zod schemas, token format + entropy, the rate limiter, monitoring.
- **Integration** (`test/integration/`, against the **real** local Supabase — no mocked client): claim overclaim/split/concurrency, the cross-party IDOR guard, RLS default-deny, the email batches, reports and takedowns. Each suite self-skips if `SUPABASE_SECRET_KEY` isn't set, so a laptop without Docker still runs the unit tests.

The app has its own jest-expo tests in `mobile/__tests__/` (`cd mobile && npm test`).

In CI the integration suites never skip: the workflow boots Supabase, exports its keys, and `test/integration/_env-required.test.ts` fails if they're missing.

## CI & deploy

Five workflows in [`.github/workflows/`](.github/workflows/):

| Workflow | Runs on | What it does |
| --- | --- | --- |
| `ci.yml` | every PR into `main`; reused by `deploy.yml` only for untested code | typecheck + unit tests; then local Supabase, the full suite, `next build`, `check:secret-leak` |
| `security.yml` | PRs into `main` | gitleaks and Semgrep over the **new commits only** |
| `deploy.yml` | push to `main`, manual | `ci` only if the PR didn't test this exact code → migrate production → trigger the Vercel Deploy Hook |
| `health.yml` | daily 07:30 UTC, manual | checks `/`, `/manifest.webmanifest` and that the cron route answers 401 without credentials |
| `mobile.yml` | PRs touching `mobile/**` or the `src/lib` modules the app bundles | the app's typecheck and tests, and an `expo export` whose bundle is checked for Supabase keys. Not a required check, so it never blocks a web deploy |

Dependabot proposes npm and Actions updates weekly, each only after a 7-day cooldown.

**Deploys go through GitHub, not Vercel's Git integration.** `vercel.json` sets `git.deploymentEnabled.main = false`, so a push to `main` only goes live after its tests pass and its migrations have been applied. If a migration fails, the old code stays live against the old schema. Preview deploys for other branches are unchanged.

**Shipping a migration:** add `supabase/migrations/00NN_name.sql`, run it locally (`npx supabase db reset`), open a PR, merge. `deploy.yml` logs the pending list (`db push --dry-run`) and applies it before deploying. **Migrations must be additive / backward-compatible**: the old code serves against the new schema for the minute or two Vercel takes to build. To rename or drop something, ship the code that stops using it first, then the migration in a later PR.

**The head guard:** a Deploy Hook builds the branch head, not a given commit. If `main` has moved on by the time a run reaches its deploy step, that run stands down and the newer run (whose migrations it hasn't seen) migrates and deploys.

### One-time setup

1. Vercel → Project → Settings → Git → **Deploy Hooks**: create one for branch `main`; copy the URL.
2. Supabase → Account → **Access Tokens**: create a personal access token. Have the project ref and database password to hand.
3. GitHub → Settings → Environments: create **`production`** (optionally restrict it to the `main` branch).
4. Add the secrets to that environment:
   ```bash
   gh auth switch -u steve-cstech
   for s in SUPABASE_ACCESS_TOKEN SUPABASE_PROJECT_REF SUPABASE_DB_PASSWORD VERCEL_DEPLOY_HOOK_URL; do
     gh secret set "$s" -R steve-cstech/yourparties -e production
   done
   ```
5. Sentry source maps: set `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` in **Vercel** (the build runs there), alongside `SENTRY_DSN`.
6. `main` is protected by two repository rulesets (Settings → Rules): no force-push or deletion, and merge only through a PR that is up to date with `main` and whose CI and security jobs pass (so nothing re-runs the tests on merge). The required checks match job names, so renaming a job in `ci.yml` or `security.yml` means updating the ruleset too.

### Re-running a deferred email batch

The daily crons don't retry. If Sentry reports `[cron] … deferred by the guest-mail budget`, raise `GUEST_SCHEDULED_HOURLY_MAX` if needed and re-trigger the batch the same day (sends already made are skipped):

```bash
curl -H "Authorization: Bearer $CRON_SECRET" "https://www.yourparties.com/api/cron/emails?kind=reminder"   # or kind=recap, kind=host_again
```

## Monitoring

- **Sentry errors** (server only — the browser SDK would blow the guest-page JS budget): uncaught errors in Server Components, actions and route handlers via `onRequestError`, plus every `reportError` / `reportWarning` in `src/lib` (email failures, funnel-write failures, Redis outages, deferred cron sends). Per-request failure sites are throttled to one Sentry event per minute per instance.
- **One Sentry Cron monitor**, `emails-reminder`, which alerts if the 17:00 UTC reminder batch doesn't check in. The free plan includes one monitor; the recap and host-again crons are unmonitored, but a failed batch still reports as an error.
- **`health.yml`** daily, which emails whoever last edited its schedule on failure.

## Search engines

- **Party pages are never listed**: `noindex` in their metadata plus an `X-Robots-Tag` header on every `/p/*` response (a promise on `/trust`).
- `src/app/robots.ts` keeps crawlers out of the APIs, sign-in returns, email links, `/admin`, `/account/` and `/created/`, but never blocks `/p/*`, or crawlers couldn't read the noindex. `src/app/sitemap.ts` lists the six public pages. Each of those pages sets its own description and `alternates.canonical`. `test/unit/seo.test.ts` pins all of this.
- `src/app/opengraph-image.tsx` is the share picture for every page without its own; party pages keep `p/[slug]/opengraph-image.tsx`.
- Google Search Console holds the `yourparties.com` Domain property (verified by a root TXT record in Vercel DNS: don't remove it). The sitemap was submitted on 2026-11-23.

## Analytics

Funnel / north-star / K-factor SQL lives in [`src/lib/analytics-sql.md`](src/lib/analytics-sql.md) — run it in the Supabase SQL editor. Bots and host views are excluded at write time, so the denominators are clean. Founders on the `ADMIN_EMAILS` allowlist also get the section-1 metrics at `/admin`.
