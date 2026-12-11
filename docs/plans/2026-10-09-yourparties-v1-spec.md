# YourParties v1: UK launch spec

**Goal:** Turn the working prototype into a public, growth-ready product on yourparties.com, launched in the UK when the core experience is ready. The original 20 Nov 2026 target is a seasonal guide, not a delivery constraint. Product quality and validated usability take priority over the date.

**Decisions so far:** build for global, market to the UK first · free at launch, with a one-off paid "Party Pass" designed in but switched off · optional host sign-in by email link (guests never log in) · installable web app (PWA), no native apps yet · solo with AI help · a coherent redesign of the core experience before further feature expansion · milestone-based delivery, with flexible timelines.

**Design companion:** [Core experience redesign](2026-10-09-yourparties-redesign-spec.md). This launch spec owns product scope and delivery gates; the companion owns proposed visual direction, page hierarchy, shared components and design acceptance criteria. Redesign scope is agreed, the visual direction is approved, and the milestone is complete.

---

## 1. What success looks like

The north-star metric stays the same: **the share of real guests who go on to create their own party within 30 days.**

| Metric | Definition | Target to keep investing |
|---|---|---|
| Guest→host conversion | Unique guest viewers (not hosts, bots or the demo) who create a party within 30 days, divided by all such viewers | ≥ 10% |
| Guests per party | Unique guest viewers per party | ≥ 8 |
| Guest participation | Viewers who RSVP, claim an item or add a song | ≥ 50% |
| Viral factor (K) | New parties created from guest pages, per party | ≥ 0.5 (≥ 1.0 = self-sustaining) |
| Second-generation parties | Parties created by a guest of a party that was itself created by a guest | ≥ 1 within 4 weeks |

```mermaid
flowchart LR
  H[Host creates] --> S[Shares in WhatsApp]
  S --> V[Guest views]
  V --> C[Guest contributes]
  C --> P[Party happens]
  P --> R[Recap + photos]
  C -.CTA.-> N[Guest creates]
  R -.CTA.-> N
  N --> S
```

## 2. Positioning (UK)

"The party everyone helps throw." One WhatsApp link: RSVP, split the bring-list, chip in through Monzo, Revolut or PayPal, build the playlist and share photos afterwards. We compete with messy group chats, not with Partiful's invite design. Copy uses British English with UK date formats, but timezone and currency are never hard-coded.

---

## 3. Phase 0: fix what we found, make the numbers trustworthy

**Progress at 9 Oct 2026:** the five code tasks in the appendix have corresponding commits. Production provisioning, deployment and live validation are not confirmed by that history. This is a progress note, not a fresh test sign-off.

1. **Fix the conversion metric.** A party only counts as a conversion if its creator has a recorded guest view on a non-demo party. Update the queries in `analytics-sql.md`, and skip demo-party claim, RSVP and song events, as the views already are.
2. **Calmer conversion prompts.** Show the pop-up card at most once per visit, and only after a guest's first contribution once the RSVP is done. It must not cover form fields. Change the pre-party wording to something like "Planning something too? Make yours in 30s". Keep "Loved this?" for the recap page.
3. **Lock down the public database key.** Add a migration with `revoke all ... from anon, authenticated` (plus default privileges) and make the row-level security test assert this.
4. **Honest remix wording.** Either copy the original party's actual items, or reword the promise as "same vibe and starter list". Plan: copy the original party's item names and quantities with no claims attached, which is more useful.
5. **Production infrastructure:** production Supabase project (London region), Vercel Pro, Upstash Redis, Resend domain on yourparties.com, Sentry error monitoring, and uptime checks. Move all per-IP rate limiting to Redis, not just the AI assistant's.

## 4. Redesign milestone, then Phase 1 launch features

### Core experience redesign (before host accounts)
- Review the current landing, guest, create, success, host and recap experiences, starting with the mobile guest→host journey.
- Agree a visual direction using representative mobile and desktop mock-ups before changing the UI. Keep the redesign scope separate from approval of the exact look.
- Establish shared tokens and accessible components, then redesign the existing core screens. Prioritise party details → RSVP → contributions on the guest page, simple creation, safe sharing, and clear host management.
- Preserve the no-login guest experience, capability-based authorization, attribution and funnel-event writes. Do not introduce client-side database writes or a new account requirement.
- Design the upcoming account, guest-list, announcement and Secret Santa features using the same system; implement those features in their own milestones below, not as hidden redesign scope.
- **Exit gate:** approved visual direction; consistent core screens; verified guest→host and host-management flows; accessibility and performance checks against section 6. Real conversion improvement must be measured after release, not assumed from aesthetics.
- **Status: complete.** Direction approved 9 Oct 2026 (Concept 02); token, guest, create, created, host, recap and landing work is committed. Validation, remaining items and evidence are recorded in the [companion design spec](2026-10-09-yourparties-redesign-spec.md) sections 9–10.

### A. Host accounts

**Progress at 10 Oct 2026:** complete, including the two gaps a post-implementation review flagged. "Throw another like this" on each My-parties card remakes that party (bring-list copied; the owner remaking their own party is correctly not counted as a conversion). Host actions now accept the host link OR the signed-in owner's session: the dashboard at `/p/[slug]/host` is session-gated, so a lost link no longer locks a signed-in host out, and host tokens no longer appear on any rendered page. Deviation from the text below: sign-in uses a custom hashed single-use-token + session system (SHA-256 at rest, atomic consumption, httpOnly cookie) rather than Supabase Auth — same passwordless UX, no extra vendor; revisit Supabase Auth if account features grow.

- Optional sign-in by email link (Supabase Auth, emails sent through Resend). There are no passwords, and guests are never asked to sign in.

**Progress addendum (10 Oct 2026):** optional "Continue with Google / Continue with Apple" buttons now sit alongside the emailed link — still host-accounts-only; guests never sign in. Hand-rolled server-side OAuth over the existing `hosts` + session tables (no Supabase Auth, no browser SDK): provider identities in `host_identities` (0015) link by known identity → provider-verified email → fail closed; the id_token is verified server-side (jose, JWKS, pinned issuer/audience/nonce), and which method hosts use is measured via `host_signed_in` events. Each provider stays inert until its env is configured; the Apple leg additionally needs the Apple Developer Program setup (Services ID, domain verification, .p8 key) and only works on https domains, so the button ships hidden until that exists.
- Hosts are prompted to "Save this party to your email" on the success page and dashboard, and the email includes the host link. **This fixes lost host links.**
- A "My parties" page lists upcoming and past parties, with a "Throw another" button that copies a past party.
- Host actions accept either the host link **or** a signed-in owner. The party is still always worked out on the server, and the existing security pattern stays in place. The browser still never gets a database client that can write.

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as ServerAction
  participant SA as SupabaseAuth
  B->>A: email (save party)
  A->>SA: send sign-in link
  SA-->>B: email via Resend
  B->>A: /auth/callback?code
  A->>SA: exchange (server-side)
  A->>A: link party.owner_id
  A-->>B: httpOnly session cookie
```

### B. Guest experience

**Progress at 10 Oct 2026:** built and browser-verified end to end.

- Guest list is on by default and the host can hide it from Settings in one tap; hidden means the section doesn't render at all (names are already public next to claims, so nothing new is disclosed — the toggle is for parties that shouldn't publish a roster).
- Announcements are pinned above the fold (newest first), and emailed to guests who said yes/maybe *and* left an address — a guest who never opted into email is never emailed. Guards: 20 per party, 400 chars (zod **and** a DB CHECK), 100 recipients per post, 10 blasts per party per hour, and every send claimed in `email_sends` before it goes out, so a retry can't double-send.
- Chip-in: `revolut.me` added to the allowlist, plus an optional host-entered total. The guest page shows "About £20 each — £40 across 2 people". Money is integer pence end to end; the suggestion rounds **up** to the next 10p so it never undershoots the host. YourParties still never touches funds.
- Templates: the spec's eleven occasions are seeded (plus the three originals) — 12 starters in all, asserted in sync with the DB CHECK by a unit test.
- Speed/a11y pass is partial: all three additions are server-rendered (no extra client JS; the guest page's axe audit reports 0 violations, 40 passes). A wider pass (images, LCP, keyboard-only run) still belongs to final hardening.

- **A guest list visible to guests**, for social proof ("Priya, Tom + 8 going"). Hosts can turn it off.
- **Host announcements:** short updates such as "We've moved inside" pinned on the guest page and emailed to guests who left an address.
- **Chip-in:** add Revolut (`revolut.me`) to the payment-link allowlist. Hosts can enter a total cost to show a suggested amount per person. YourParties never handles the money.
- **UK occasion templates:** Birthday, BBQ, House party, Christmas do, Secret Santa, Hen/Stag, Games or watch night, Bonfire night, Kids' party, Leaving do, Dinner party.
- Guest page speed and accessibility pass (see section 6).

### C. After the party

**Progress at 10 Oct 2026:** complete. The recap page already had the photo wall, the "who brought what" thanks and the playlist; it now leads its prompt with the spec's **"Throw the next one"** wording and routes through `/create?from=` so the new party inherits the starter list.

- Emails are built and runnable, but only *scheduled* in production: `vercel.json` registers two Vercel Cron entries (17:00 UTC reminder, 09:00 UTC recap) against `/api/cron/emails?kind=…`, which is guarded by `CRON_SECRET` and refuses to run in production without it. Locally `scripts/send-reminders.mjs` drives the same endpoint. One implementation (`src/lib/cron-emails.ts`) serves both, and every send is claimed in `email_sends` first, so a retry or an overlapping run can't double-send. **Owner action:** set `CRON_SECRET` on Vercel or the batches won't run.
- PWA is installable: manifest, icons (SVG source rasterised to PNG for iOS), an offline fallback page, and a host-only "add to home screen" prompt. The service worker caches only the offline page — never guest data.

- The recap page gets a photo wall, "who brought what" thanks, the playlist and a prominent **"Throw the next one"** prompt. This is the second viral moment.
- Emails (opt-in, using the existing per-guest send log): a reminder the day before, and a "Photos are in" recap email the morning after. Both run on Vercel Cron.
- **Installable app:** web app manifest, icons, offline fallback page, and an "Add to home screen" prompt for hosts only.

### D. Secret Santa: the seasonal launch hook

**Progress at 10 Oct 2026:** complete and browser-verified end to end.

A Secret Santa is a party with `kind = 'secret_santa'` — it keeps every existing surface (RSVP, bring-list, playlist, recap) and adds a draw, rather than being a parallel product. The create form has a "🎅 This is a Secret Santa" option.

- Guests join with a name and optional email/wishlist. Email is the backup: the draw emails each member a private link (`/p/[slug]/santa/[memberToken]`) that works without the cookie, and the email deliberately does **not** name the match, so a shared inbox or a notification preview can't spoil it.
- Each guest sees only their own match. That is enforced by what the queries select, not by UI hiding: `assigned_to_id` is read only by the two functions that resolve one member's own match. The participant list — which the host sees too — selects names and wishlist *presence* only.
- The draw is a derangement, refuses to run twice (so a match can't change after someone has been told), and is guarded by a per-party `email_sends` claim so no one is emailed twice.
- `email_sends` gained `santa_member_id` and a nullable `rsvp_id` so the draw's emails are logged the same way as reminders and announcements.

- A party type where guests join with a name and optional email. The host sets a budget and draw date, then runs the draw.
- Each guest sees **only their own** match, tied to their browser cookie, with an email backup so a lost cookie isn't fatal. Hosts can't see the matches. Wishlist notes are optional.
- Every participant needs their own link and comes back to see who they drew, which makes this a strong source of new hosts in November and December.

### E. Trust, safety and admin
- A "Report this party" link on guest pages, plus a founder-only admin page (allowlisted email) to review reports and take parties down.
- A Cloudflare Turnstile check on party creation, only when rate limits suggest abuse.
- A live metrics page in the admin area showing the section 1 table.

### Final milestone: hardening and soft launch
Load test (500 concurrent guests on one party), accessibility audit, legal review, then a soft launch to your own network before public marketing.

## 5. Data model additions

```mermaid
erDiagram
  hosts ||--o{ parties : owns
  parties ||--o{ announcements : has
  parties ||--o{ santa_members : has
  santa_members ||--o| santa_members : gives_to
  parties ||--o{ reports : receives
  parties ||--o{ email_sends : logs
```
- `hosts` (id = auth user id, email, created_at), and `parties.owner_id` (nullable, `on delete set null`).
- `parties` gains `guest_list_visible` (bool), `cost_total_pence` (nullable), and `kind` ('party' | 'secret_santa').
- `announcements`, `santa_members` (with token ownership and `assigned_to_id`), and `reports`.
- `reminder_sends` becomes a general `email_sends` table with kinds `reminder | recap | announcement | santa`.
- Every new table follows the existing rules: `party_id` stored on child rows, row-level security on with no policies, access granted only to the server role, and any new events added to both the event-name type and the database check constraint.

## 6. Non-functional requirements
- **Speed:** guest page loads its main content in under 2.0s on a mid-range phone over 4G, with under 120 KB of JavaScript for the guest route. Shared link previews (unfurls) render in WhatsApp, iMessage and Slack.
- **Reliability:** 99.9% uptime target, with Sentry alerts on errors. Logging never blocks a user action.
- **Security:** keep the existing rules (the server derives which party an action applies to, and the browser never holds a database client that can write). Durable rate limits on every public action. Check that the secret key doesn't appear in the browser code on every build.
- **Privacy and compliance:** UK GDPR. Register with the ICO (data protection fee). Only strictly necessary cookies, with analytics kept server-side using random IDs; a solicitor should confirm no cookie banner is needed. Emails are transactional only, with no marketing without opt-in. Minimum age 13. Party deletion erases personal data.
- **Accessibility:** WCAG 2.2 AA on the guest, create and host pages.
- **Cost guards:** the AI assistant shuts off if Redis isn't configured, with a daily spending cap. Photos are limited to 5 MB and resized on upload.

## 7. Go-to-market (UK)
- **Seeding:** 20–30 real parties from your own network during soft launch, measured with the corrected metrics.
- **Seasonal calendar:** Christmas dos and Secret Santa (Nov–Dec), New Year's Eve, Burns Night, Valentine's/Galentine's, then the summer BBQ and World Cup 2026 watch-party style events.
- **Channels:** the product's own viral loop first. Then TikTok and Instagram "party hack" content, university societies, and the hen-do and kids'-party communities. Paid ads only once K ≥ 0.5.
- **Going global:** start once the UK conversion target is met. The product is already English-only and has nothing UK-specific hard-coded.

## 8. Later (after launch, not in this spec's build)
"When works?" date polls · co-hosts · web push notifications for hosts · Spotify public approval · Party Pass via Stripe (premium themes, unlimited photos, custom link, no branding) · native apps · other languages.

## 9. Delivery and checks
- Delivery follows readiness gates rather than fixed weekly deadlines: Phase 0 code and infrastructure → approved design direction → core redesign → launch features → hardening and soft launch. Production account setup can proceed alongside design work.
- Before UI implementation, review the companion design spec and representative mock-ups together. Record the approved direction there; neither this scope update nor a draft design proposal constitutes approval of a specific visual treatment.
- Each milestone follows the existing workflow: tests written first, `npm run typecheck`, `npx vitest run`, `npm run build`, `check:secret-leak`, and a manual browser walkthrough of the full guest→host loop, followed by a commit.
- **Account setup remains separate:** Vercel, Supabase production, Upstash, Resend, Sentry, domain DNS and ICO registration need owner setup or explicit authorization. Saved plans and code commits do not establish that these services are ready.
---

## Appendix: Phase 0 task plan

Each task: test first, implement, `npm run typecheck`, `npx vitest run`, commit.

1. **Trustworthy conversion metric.**
   - `src/lib/funnel.ts`: `guestFunnelPartyId(slug)` returns the party id only when the slug is not the demo party and the caller is not the party's host. Guest event writes in `claims.ts`, `rsvp.ts`, `songs.ts`, `photos.ts` and `track.ts` log only when it returns an id (the user action itself always proceeds).
   - `create-party.ts`: a party created from the demo party keeps the remix pre-fill but is **not** attributed (no `origin_party_id`, no `guest_to_host_converted`); `party_created` gets `from_demo: true`.
   - `analytics-sql.md`: a conversion counts only when the converting guest token has a recorded `guest_viewed` and created the party within 30 days of that first view. Conversions read from append-only `events`, so deleting a party never changes history.
2. **Calmer conversion prompts.** The pop-up card renders inline (never over form fields), at most once per browser session per party, and only once the guest has RSVPed. Pre-party wording: "Planning something too?". The recap keeps "Loved this?".
3. **Lock down the public key.** Migration `0010_revoke_public_roles.sql` revokes all table, sequence and function privileges in `public` from `anon` and `authenticated`, including default privileges for future tables. The RLS test checks every table.
4. **Honest remix.** When the remixer keeps the origin party's starter-list choice, the new party copies the origin's actual item names and quantities (no claims). Picking a different list uses that template.
5. **Durable rate limits.** `rateLimit()` becomes async and uses Upstash Redis (fixed window) when configured, falling back to the in-memory limiter locally or if Redis errors. Every public action and `/api/assist` share it.
