# YourParties redesign — consolidated handover (Phase A + Phase B)

**For:** Claude Code, working in the `yourparties` repo.
**Cross-referenced against:** repo state on 14 Oct 2026 (`supabase/migrations/0001–0020`, `src/**`, `CLAUDE.md`, `docs/plans/2026-10-09-yourparties-redesign-spec.md`).
**Design source of truth:** `Redesign - Final.dc.html` (all screens), `Redesign - States.dc.html` (RSVP lifecycle, empty, recap), `Redesign - Landing.dc.html`, `Item Icons.dc.html`. Screenshots in `screenshots/`.
**Detail specs (still valid, referenced below):** `README.md` (all screens, §1–9), `LANDING.md`, `GUEST.md`, `ICONS.md`.

Read `CLAUDE.md` in the repo first. Every rule there holds: reads in Server Components, writes in Server Actions, `party_id` re-derived from the slug/host-token capability, no `*Row` types to the client, funnel events are product code, additive migrations only.

---

## 0. What is already shipped (verified in the codebase — do NOT redo)

The earlier handoff docs were written before several pieces landed. These are **done** and the docs' "later"/"Phase B" wording for them is stale:

| Piece | Evidence in repo |
|---|---|
| Landing redesign (`LANDING.md`) | `src/app/page.tsx` has `.nav--hero`, `.btn-light`, `.cta-band`; `HowItWorks.tsx`, `ScrollToHow.tsx` exist; CSS blocks "hero band", "how it works", "what you get", "closing CTA band" in `globals.css` |
| Icons half A (new set, regex, key API, tests) | `icons.tsx` has `IconBurger/Sausage/Bread/Leaf/Glass/Ice/Camera`, `IconPlate` redrawn, `ITEM_ICONS`, `ItemIcon({name, icon})`; `src/lib/item-icons.ts` holds `ITEM_ICON_KEYS/LABELS/guessItemIcon`; `test/unit/item-icon.test.ts` (22 cases + CHECK-sync test) |
| Icons half B (host-chosen icon) | `0019_item_icon.sql` (`items.icon` + `item_icon_set` event); `ItemRow.icon`/`ItemView.icon` in `types.ts`; `hostAddItemInput.icon`, `hostSetItemIconInput` in `validation.ts`; `hostAddItem` + `hostSetItemIcon` in `actions/host.ts`; `IconPicker.tsx` (popover ≥900, bottom sheet <900, scroll lock, roving focus); `.icon-pick*` CSS; wired into `HostAdmin.tsx` add row and `.needrow__icon` |
| `IconTarget` concern | Not needed — `icons.tsx` comment confirms nothing rendered the old target glyph |
| Guest page (`GUEST.md` §1–8) | `GuestBoard.tsx` wraps both columns (`.guest-grid`, `.guest-grid__invite`, `.guest-grid__board`, `.invite-actions` with share popover + chip-in hint); `RsvpWidget.tsx` has `.rsvp-summary` returning-guest row; `BringList.tsx` has `.item-edit` row with stepper/Save/"I can't bring this after all"; `HostUpdates.tsx` with `<details>` expander; `avatar.ts` shared tints; mobile rules at `globals.css` ~l.1493–1552 |
| `update_claim` (GUEST.md §4a / §10.2) | `0020_update_claim.sql` (locks item then own claims, folds legacy duplicates, `guest_claim_updated` event); `updateClaimInput`; `updateClaim` action in `actions/claims.ts`. **Decision §10.2 is closed: new RPC, not an upsert on `claim_item`.** |
| Host-name fallback (GUEST.md §10.1) | `p/[slug]/page.tsx` passes `hostName ?? 'The host'` into `HostUpdates`. Decision on a real `parties.host_name` column is still open — see Phase B item B3. |
| `--card-tint` token | `globals.css` `:root` l.14 |

**Landing — four minor follow-ups still open** (from the implementation review): (1) confirm step-2 preview copy matches the real `/created` flow once Phase A1 ships; (2) check no global `scroll-behavior: smooth` interferes with the `ScrollToHow` reduced-motion branch; (3) `.btn-light` shadow weight over the hero photo at 375px; (4) `public/landing/hero.jpg` is still the seed-party cover — ship a licensed/own photo.

---

## 1. Phasing

**Phase A — remaining screens, no schema change.** Everything below is UI + client state + existing actions/loaders. Ships screen by screen; each is independently deployable.

- A1 Party created
- A2 Sign-in
- A3 My parties (UI; the meta line degrades gracefully until B1)
- A4 Host dashboard (rail + mobile tab bar + panel restructure)
- A5 Recap

**Phase B — server/data changes that unlock the last details.** Each is a small, additive migration or loader change. None blocks a Phase A screen from shipping; they fill in what A3/A4/A5 render as "—" or omit.

- B1 `listOwnedParties` aggregates for the My parties meta line
- B2 Relative-day label in `datetime.ts` for the host rail
- B3 `parties.host_name` (decision required)
- B4 Recap photo count on past parties (folds into B1)
- B5 Email template palette (`src/lib/email.ts`) — already listed as a known remainder in the repo spec §9

Order: A1 → A2 → A3 → A4 → A5, then B1 → B2 → B3/B4 → B5. A4 is the big one; budget it as half the Phase A effort.

---

## Phase A

### A1. Party created — `src/app/created/[hostToken]/page.tsx`, `SaveToAccount.tsx`, `ShareButtons.tsx`

Spec: `README.md` §5. Board: `Redesign - Final.dc.html` row 4 "Created" + mobile created phone. Screenshot `screenshots/03-created.png`, `07-mobile-…png`.

**Today** (`created/[hostToken]/page.tsx`, 88 lines): `.success` tick + "{title} is live"; a `.card` "Share your invite" with `<ShareButtons>`; `<SaveToAccount>`; a `.card.danger` that **prints the raw `hostUrl` in a `<code class="linkbox">`** and links "Open host dashboard →".

**Target structure**

```
<main class="shell">
  <header class="created-head">          eyebrow "It's live" (--go) · h1 "Now invite people" · sub
  <section class="card share-card">      ONE share card, --shadow-raised
    <div class="share-card__band">       64×48 cover thumb (or espresso swatch) · eyebrow "Guest invite · public" (pop) · title · "Preview" link →
    <div class="share-card__body">       URL input + .btn-primary "Copy" on one row · 3-up WhatsApp / Messages / More…
  <section class="card warn host-card">  eyebrow "Your host link · private" (--warn-ink) · one line · <SaveToAccount variant="inline"/> · "or copy the host link · open the dashboard →"
```

**Changes**
- Drop `.success__check` + "{title} is live". New header: `.eyebrow` in `--go`, `h1` 800 1.9rem "Now invite people", `.muted` "Send this link to your group chat. Everyone pitches in from there."
- Band: `background: var(--card-tint); border-bottom: 1px solid var(--line-soft); padding: 14px 18px; display:flex; gap:12px; align-items:center`. Cover thumb `64×48, radius 8, object-fit: cover`; no cover → `linear-gradient(135deg,#1f120c,#4a2e1f)` swatch. `party.cover_image_url` is on `PartyRow` already. "Preview" = `<a href=guestUrl target=_blank rel=noopener>` `.link-btn`.
- `ShareButtons` gets a `layout="created"` prop (or a sibling component) rendering: row `grid-template-columns: 1fr auto` (URL `.input` readOnly + `.btn-primary` Copy), then `grid repeat(3,1fr)` of `.btn-ghost` WhatsApp / Messages / More…. **"More…" calls the existing `nativeShare`**, falling back to `copy()`; the Email `mailto:` moves out of the row (it lives in the native sheet). Keep `log('whatsapp'|'share_sheet'|'copy')` exactly as now — these feed `link_shared`.
- Mobile (<640): "Share…" becomes a full-width `.btn-primary.btn-block` above the 3-up row (same `nativeShare`).
- **Host link card**: reuse `.warn` tokens (`--warn-bg/--warn-line/--warn-ink`; `.danger .card__title, .warn .card__title` already colour the title). Copy: "This is the only way back into your party. Save it to your email so you never lose it." **Remove the `<code class="linkbox">{hostUrl}</code>` — the token no longer prints on the page.** Replace with a final `.85rem` line: `<button class="link-btn">copy the host link</button> · <Link href=hostUrl>open the dashboard →</Link>`. The copy button writes `hostUrl` to the clipboard (client component; the token is already in the URL the host is on, so this adds no exposure).
- `SaveToAccount` gains `variant="inline"`: for `anon` renders label-less `input + .btn-primary "Email it to me"` on one row (`grid 1fr auto`), no surrounding `.card`, no `h2`; `signed-in` renders the one-tap "Save to my account" button inline; the three saved states render the existing "Saved" badge line inline. Default variant unchanged for the host dashboard until A4 lands.
- `.rise`/`.rise-2`/`.rise-3` on header, share card, host card.

**Reuse:** `nativeShare`, `recordShare`, `useEmailLink`, `accountStateFor`, `.badge--private`, `.warn`.
**Delete:** `.success*`, `.linkbox` usage here (grep — `.linkbox` may be used by `QrPoster`/admin; keep the class if so).

**Acceptance**
- [x] Host token never appears as visible text or in an OG tag; it is only the dashboard `href` and client-component props (the copy button's URL, `ShareButtons`' host identity) in the RSC payload — the same exposure as the URL the host is already on.
- [ ] Copy / WhatsApp / More… each log one `link_shared` with the same channel strings as today.
- [ ] All five `AccountState` kinds render correctly inline (anon form, signed-in one-tap, owned, saved-signed-out, owned-by-other).
- [ ] 375px: band stacks thumb-left/text-right, Share… button full width, no horizontal scroll.
- [ ] `robots noindex` and `force-dynamic` unchanged.

---

### A2. Sign-in — `src/app/signin/page.tsx`, `SignInForm.tsx`

Spec: `README.md` §7 "Sign-in". Board: row 4 "Sign in" + mobile sign-in phone. Screenshot `05-sign-in.png`.

**Today:** `.page-head` + `BackHome` + h1 "Sign in" + provider-dependent sub; `.card` of social buttons (Apple is `.btn-dark` with a white mark); "or use email instead"; `<SignInForm>` in its own `.card` with a labelled input.

**Changes**
- Remove the outer `.card` wrappers (both). Keep `BackHome` (logo) at top.
- `h1` 800 2rem, two lines via `<br>`: "Hosts, sign in." / "Guests never need to." Sub `.muted`: "Keeps every party you've thrown in one place. No password — just a link." (drop the provider-dependent variants — the buttons themselves say what's available).
- **Email first.** `SignInForm`: input becomes pill — `.input.input--pill` (`border-radius: 999px; padding: 13px 16px; font-size: 1.02rem`), placeholder "you@email.com", `aria-label="Your email"`, no visible label; button `.btn-primary.btn-block` 48px "Email me a sign-in link". The `sentTo` state keeps today's copy, rendered without a card. The footnote "No password. Hosting doesn't need an account…" is removed (the h1 says it).
- Then, **only when `google || apple`**: an "or" divider (`display:grid; grid-template-columns: 1fr auto 1fr; gap 12px; align-items:center; .82rem --muted`, hairlines `1px var(--line-soft)`), then a 2-up `grid repeat(2,1fr); gap 10px` of `.btn-ghost` "Google" / "Apple" with their marks at 18px. **Apple mark becomes `fill: var(--ink)`** (button is light now); drop `.btn-dark` here. When only one provider is enabled, that button spans both columns.
- `errorMessage` block unchanged in copy; render it between the h1 block and the form.
- Signed-in state: keep today's card as is.

**Acceptance**
- [ ] With no provider env set: h1, sub, pill input, button — nothing else. No "or" divider.
- [ ] `?error=expired|denied|oauth|rate` messages unchanged.
- [ ] Still renders (never redirects) for a signed-in visitor — the retry-loop rule in `CLAUDE.md`.
- [ ] Email input is the first tab stop after the logo. axe clean (input has `aria-label`).

---

### A3. My parties — `src/app/parties/page.tsx`

Spec: `README.md` §7 "My parties". Board: row 4 "My parties" + mobile phone. Screenshot `04-my-parties.png`.

**Today:** `.page-head` h1 + "Signed in as …"; one `.card` per party with three `.btn-sm` (Open dashboard / View as guest / Throw another like this); bottom row "Throw another party" + `SignOutButton`. `listOwnedParties` selects `title, guest_slug, starts_at` only.

**Changes**
- Header row `display:flex; justify-content:space-between; align-items:flex-end; gap 16px; flex-wrap: wrap`: left `h1` + `.92rem --muted` "{email} · <SignOutButton variant="link">sign out</SignOutButton>"; right `.btn-primary` "+ New party" → `/create`. (`SignOutButton` needs a `variant="link"` rendering `.link-btn` — check its current props.)
- Split with `isPartyOver(p.starts_at)` into **Upcoming** and **Past**; each group under a `.section-label` (exists at `globals.css` l.1321) and rendered as **one `.card` with rows**: `display:grid; grid-template-columns: 48px minmax(0,1fr) auto; gap 14px; align-items:center; padding: 14px 16px; border-top: 1px solid var(--line-soft)` (first row no border; card padding 0).
  - Date block 48px: `background: var(--paper); border: 1px solid var(--line-soft); border-radius: 10px; text-align:center`; month `.62rem 800 uppercase` in `--pop` (upcoming) / `--muted` (past); day `1.2rem 800`. Null `starts_at` → "TBC" in the day slot, month blank. Format server-side from `starts_at` (add `formatMonthDay(iso) → {mon:'OCT', day:'18'}` to `datetime.ts`, UK tz like `formatWhen`).
  - Title 700 over a meta line `.85rem --muted`. **Until B1 lands** the meta line is just `formatWhen(starts_at)` for upcoming and "Past party" for past. After B1: "Tue 18:00 · {going} going · {open} items open" / "{came} came · {photos} photos".
  - Right action: upcoming → `.link-btn` "Open ›" and the **whole row is a `<Link href=/p/{slug}/host>`** (wrap the row; keep the inner elements non-interactive); past → `.btn-ghost.btn-sm` "Throw another like this" → `/create?from={slug}`.
- **"View as guest" is removed here** (moves into the dashboard rail in A4).
- Sort: upcoming ascending by `starts_at` (soonest first), past descending. Undated parties go at the end of Upcoming.
- Empty state card copy unchanged; `?saved=1` `.ok` line unchanged.
- Signed-out state unchanged.

**Acceptance**
- [ ] No host token anywhere (unchanged invariant; `listOwnedParties` still doesn't select it).
- [ ] Upcoming/Past split matches `isPartyOver` exactly (same helper the recap uses).
- [ ] Row-as-link: keyboard focus ring on the whole row; screen reader announces "{title}, Open".
- [ ] Group header omitted when its list is empty.

---

### A4. Host dashboard — `HostDashboard.tsx`, `HostAdmin.tsx`, `SaveToAccount.tsx`

Spec: `README.md` §6 (desktop + mobile). Board: row 3 "Host desktop" (rail is interactive — click Overview/Guests/Bring-list/Settings) + row 1 mobile host phone (bottom tabs). Screenshots `02-host-desktop.png`, `07-mobile-…png`.

**Today** (`HostAdmin.tsx`, 1112 lines, client): `.host-head` (eyebrow "Host view", title, "Your party, coming together.", Preview invite + Copy guest link), horizontal `.host-tabs` tablist (`TABS` = overview/guests/list/settings, arrow-key handler `onTabKey`, `panel(t)` helper), `.stat-grid` of four `Stat` cards with `CountUp`, `.roster`/`.needrow` lists, announcement composer + `.announce-list`, `.item-add` with `IconPicker`, theme chips, `QrPoster`, delete-with-DELETE. `HostDashboard.tsx` renders `.shell--wide` + `.page-head` "← View as guest" + `<InstallPrompt/>` + `<HostAdmin accountCard={<SaveToAccount/>}>`.

This is a **restructure of an existing, working component** — move markup between panels and change the chrome; do not rewrite the state/actions layer. All of these already exist and are reused unchanged: `run`, `onSubmit`, `base`, `toggleGuestList`, `removeAnnouncement`, `deleteClaim/Song/Rsvp/Photo/Party`, `hostReassignClaim`, `iconOverrides`, `newName/newIcon`, `guests` memo, `goTo`, `onTabKey`, `panel`.

#### A4.1 Shell + rail (desktop ≥ 900)

`HostDashboard.tsx`: `<main class="shell--wide host">` → `<div class="host-grid">` (`grid-template-columns: 260px minmax(0,1fr); gap: 32px; align-items: start`). Remove `.page-head` and the top-level `<InstallPrompt/>` (both move into the rail). Pass new props into `HostAdmin`: `backHref` + `backLabel` (`hostToken === '' ? ['/parties','← All my parties'] : [`/p/${slug}`,'← View as guest']`), `whenRelative` (B2; render `whenLabel` alone until then).

Inside `HostAdmin`, the first child is `<aside class="host-rail">` (`position: sticky; top: 24px`):
1. Back link (`.back`).
2. `.eyebrow` "Hosting" (pop); `h1` 800 1.6rem (replaces `.host-head__title`); one `--muted` line: `{whenLabel}` + (` · {whenRelative}` when B2 is in). Drop "Your party, coming together."
3. **The existing `TABS` rendered vertically** as `.host-rail__nav[role=tablist][aria-orientation=vertical]`: keep `id`, `role="tab"`, `aria-selected`, `aria-controls`, roving `tabIndex`, `onKeyDown={onTabKey}` — extend `onTabKey` so ↑/↓ also move (currently ←/→/Home/End). Each `.host-rail__item`: `display:flex; justify-content:space-between; width:100%; padding: 10px 12px; min-height: 44px; border-radius: 10px; font-weight: 600`; active `background: var(--card); box-shadow: var(--shadow-card); color: var(--ink)`; inactive `color: var(--muted)`. Right-aligned count `.78rem --muted`: Guests → `rsvps.length`, Bring-list → `"{stillNeeded} open"`, others none.
4. `.btn-primary.btn-block` "Copy guest link" (existing `copyGuest`), `.btn-ghost.btn-block` "Preview invite" (existing anchor).
5. `<InstallPrompt variant="note"/>` — restyle the existing component as the dashed `.install` note already in CSS (l.994): "Keep this on your phone — add to home screen" + ✕. Same `beforeinstallprompt`/dismiss logic.

Delete `.host-head*` and the horizontal `.host-tabs` markup from `HostAdmin` (keep the `.host-tabs__tab` CSS — the guest board reuses it).

`{msg && <p class="ok" role="status">}` moves to the top of the content column.

#### A4.2 Overview panel

- **Headline numbers** replace `.stat-grid`/`Stat`: `display:flex; gap: 28px; flex-wrap: wrap` of four `<div class="num">`: `2.4rem 800` figure (`<CountUp>` kept) + `--muted 600` label beneath. Colours: going `--go`, maybe `--amber-deep`, items open and songs `--ink`. Delete the `Stat` component and `.stat*` CSS after.
- **Composer** (existing `postAnnouncement` form): one white card row `display:grid; grid-template-columns: 36px minmax(0,1fr) auto auto; gap 10px; align-items:center` — 36px host avatar (`avatarStyle(title)` from `avatar.ts`, initial of title), input `.input.input--pill` (`background: var(--card-tint)`) placeholder "Tell your guests something — a change of plan, where to park…", the existing "Email guests" checkbox, `.btn-primary` "Post". Keep `ANNOUNCEMENT_MAX_CHARS` and the per-party cap messaging. Expose a `ref` so **Nudge** (below) can prefill + focus.
- **Two columns** `grid 1fr 1fr; gap 18px` (stack <640):
  - *Still needed*: open items only (`needed`), each row name 700, "`{have} of {qty_needed}`" `.82rem --muted`, 6px track `background: var(--line-soft); radius 999` with fill `--accent`, `--amber` at ≥50%. Clicking a row → `goTo('list')` (existing). Footer: inline add row (**reuse the `.item-add` form + `IconPicker` as-is**, compact) and `.link-btn` "Edit list →" → `goTo('list')`.
  - *Responses*: three rows Going / Maybe / Can't — `.badge--yes|maybe|no` left, up to five overlapping 28px avatars (`avatarStyle`, `margin-left:-8px`, `box-shadow: 0 0 0 2px #fff`), names `.88rem --muted` ("Sam, Priya and 3 more"). Below, when `maybe > 0`: "{names} are still a maybe. <button class="link-btn">Nudge them</button>" — Nudge sets the composer value to "Still deciding? Let us know either way by Friday." and focuses it (client only).
- **Recent updates** card: existing `.announce-list` + `Delete` (`removeAnnouncement`) unchanged, retitled.
- Spotify result banner (`spotifyResult`) stays where it is today (it already opens the Guests tab).

#### A4.3 Guests panel

- Heading row: `h2` "Guests" + `.muted` "{going} going · {maybe} maybe · {cant} can't".
- Segmented filter All / Going / Maybe / Can't: `.segfilter` (`display:inline-flex; background: var(--line-soft); border-radius: 999px; padding: 3px`), active segment `background: #fff; box-shadow: var(--shadow-card)`; `role="radiogroup"`/`radio` (pattern already used by `.seg`). Client state `guestFilter`.
- Grid `1.2fr .8fr; gap 18px` (stack <900):
  - *Roster card*: the existing `guests` memo rows → `grid 36px minmax(0,1fr) auto auto`: avatar, name (+ "+{n}" when `party_size > 1` — add `partySize` to the `Guest` interface from `rsvps`), sub-line `.85rem --muted` listing what they bring ("Burgers · 12, a pudding") and song count; `.badge--{status}`; a **"···" menu** (`<details class="menu">` with `summary` 36px) holding the existing three actions: "Remove RSVP" (`deleteRsvp`), "Reassign claim…" (`hostReassignClaim` — exists in `actions/host.ts`; today's inline UI for it moves here), "Remove their claims" (`deleteClaim` for each). Replaces the three inline `.link-btn` "remove"s.
  - *Right column*: Playlist card (existing songs list + `deleteSong`, "Create on Spotify" link in the `.card__head` when `spotifyEnabled`), then Guest photos card (existing `.photo-grid` + `deletePhoto`).

#### A4.4 Bring-list panel

- Heading `h2` "Bring-list" + `.muted` "{stillNeeded} of {items.length} still open".
- One `.card` `max-width: 720px`: the existing `.item-add` + `IconPicker` + hint on top (unchanged — it's already per `ICONS.md` B4). Rows `grid 36px minmax(0,1fr) auto`: `IconPicker size=36` (unchanged), name 700, right "`{claimed} of {qty_needed}` claimed" or "All sorted ✓" (`--go`) + `.link-btn` "remove" (`hostRemoveItem`); 6px progress bar under (fill as Overview, `--go` when complete); claimants line `.84rem --muted` ("Sam · 12, Alex · 8").
- `.needrow`/`.roster` CSS stays for anything else that uses it; delete once unused.

#### A4.5 Settings panel

Two columns `grid 1fr 1fr; gap 18px` (stack <900).

Left:
- **Party details** — existing `hostEditDetails` form: Title; When + Rough headcount on one row (`grid 1fr 1fr`); Where; Vibe; `.btn-primary` "Save details" (not block).
- **Chipping in** — existing `hostSetPayment` form: payment link + total on one row; live line "Guests currently see about {formatPence(suggestedPerPersonPence(total, headcount))} each" (compute client-side from the controlled inputs; `money.ts` is client-safe); `.btn-ghost` "Save".
- **Privacy** card, two rows: "Show who's coming" as a **44×26 switch** (`<button role="switch" aria-checked>`; posts the same `toggleGuestList`) replacing the show/hide button; and the `accountCard` (`<SaveToAccount variant="row"/>` — renders a single row "Saved to {email}" + `.badge--done`, or the inline form from A1 when anon).

Right:
- **Look** card: cover preview 160px tall (`.cover-preview` exists) with "Change photo" (`hostSetCover`, file input) / "Remove" (`hostRemoveCover`) pills overlaid bottom-right (`background: rgba(255,255,255,.92)`); then the existing `.theme-chip` row under "Theme — colours the invite card and page" (`hostSetTheme`).
- **Invite poster** row: 72px QR thumb (render `QrPoster`'s QR small — check what `QrPoster` exposes; add a `thumb` prop if it only renders the print view), one line of copy, `.btn-ghost` "Print" → existing print handler.
- **Delete this party**: existing typed-DELETE confirm, in `.warn` colours (today it's `.card.danger`; same tokens).

Secret Santa (`santa` prop) panel: keep wherever it renders today (Guests panel is the natural home); not restyled.

#### A4.6 Mobile (< 900)

- `.host-grid` → one column. `.host-rail` → **fixed bottom tab bar** `.host-tabbar`: `position: fixed; inset: auto 0 0 0; display:grid; grid-template-columns: repeat(4,1fr); padding: 8px 0 calc(4px + env(safe-area-inset-bottom)); background: rgba(242,237,231,.92); backdrop-filter: blur(10px); border-top: 1px solid var(--line-soft); z-index: 30`. Same four tab buttons (same `role=tab`, same handler) with 22px icons over `.68rem 700` labels: Overview = concentric-circle target (new `IconTarget`: `<circle r=8/><circle r=3/>` — add to `icons.tsx`), Guests = `IconPeople`, Bring-list = `IconList`, Settings = new `IconGear`. Active `--ink`, inactive `--muted-2`. Add `padding-bottom: 80px` to `main` so content clears the bar.
- Header above content: "← My parties"/"← View as guest" left, small `.btn-primary.btn-sm` "Copy guest link" right; then eyebrow + title. Preview invite drops to the Settings list.
- Overview numbers `1.9rem` in a 4-up row; composer is one pill with an inline "Post"; Still needed shows four rows + "+ {n} more" (`goTo('list')`); Responses shows badges + avatar stacks only (names hidden).
- Guests: filter + roster (sub-lines `text-overflow: ellipsis`).
- Settings: a grouped list card with chevron rows (`IconChevron`) — Party details, Look, Chipping in, Show who's coming (switch inline), Invite poster, Saved to your account — each row toggles its form open **in place** (accordion; `aria-expanded`) rather than a full-screen sheet, to keep one component tree. Install note; "Delete this party…" as a `--pop` text link at the bottom that reveals the DELETE confirm.
- Hide the rail's install note here; show it under the Settings list.

Use the existing `useMediaQuery(MOBILE_QUERY)` hook (`use-media-query.ts`) where the DOM differs (rail vs tab bar, Settings accordion); CSS alone for the rest.

#### A4.7 Acceptance

- [ ] Every existing host action is still reachable: edit details, theme, cover set/remove, payment, guest-list toggle, add/remove item, set item icon, remove claim, reassign claim, remove song, remove RSVP, remove photo, post/delete announcement, Spotify export, QR print, delete party. Grep `actions/host.ts` exports against the JSX.
- [ ] Tablist: ↑/↓ and ←/→ both move; Home/End; `aria-orientation="vertical"` on desktop; `hidden` panels unchanged.
- [ ] Both routes render: `/p/[slug]/host/[hostToken]` (back = View as guest) and `/p/[slug]/host` (back = All my parties, `hostToken === ''`). No token in the DOM on the session route.
- [ ] `revalidateHost` still refreshes both routes after each action.
- [ ] Spotify return lands on Guests with the banner; flash cookie cleared.
- [ ] 375px: bottom bar visible on all four tabs, content not obscured, 44px targets, no horizontal scroll; 320px passes too (repo spec §8).
- [ ] axe clean; `role="switch"` announces state; "···" menu is keyboard operable.
- [ ] Host route first-load JS stays ≤ ~125 kB (today 122 kB) — no new deps.

---

### A5. Recap — `PartyRecap.tsx`, `p/[slug]/page.tsx` (`isPartyOver` branch)

Spec: `README.md` §4. Board: `Redesign - States.dc.html` row 3. Screenshot `11-states-recap.png`.

**Today:** vertical stack — `.invite` header (plain band, "That's a wrap", headcount sentence), `PhotoWall` with name input, Who came, Thanks for bringing, The playlist, Share the memories, sticky `CreateYourOwnCta`.

**Changes**
- Reuse `.guest-grid` (two columns ≥900, one below). `page.tsx` passes `coverImageUrl`, `spotifyPlaylistUrl` (guest-safe? — `spotify_playlist_url` is **not** in `PARTY_PUBLIC_COLUMNS`; add it there and to `PartyPublic` — it's a public Spotify URL, safe for guests; this is the one small server touch in A5) and the counts.
- **Left card**: cover `filter: saturate(.9)` (or plain band); `.eyebrow` "That's a wrap" in `--go`; title; one sentence `"{when} · <strong>{headcount} came</strong>, {broughtCount} brought something, {songs.length} songs on the playlist."` (omit zero clauses). RSVP region becomes **"Add your photos"**: `.card__title` + the existing name input (no label; `aria-label`) + `.btn-primary.btn-block` "Upload photos" wired to `PhotoWall`'s upload (expose the file-input trigger via a prop or `children` slot — read `PhotoWall.tsx` first).
- Under the card: espresso card `background: var(--ink); color:#fff; radius 14; padding 18` — eyebrow "Loved this?" `#e8c9a3`, copy "Throw the next one. Your page starts with this bring-list, ready to tweak.", `.btn.btn-light` "Throw the next one" → `CreateYourOwnCta` link target with `afterParty` (reuse its href/`cta_clicked` logging — don't duplicate the funnel write).
- **Right column**: Photos card first (`.photo-grid` → `repeat(4,1fr); gap 8px`; first item `grid-column: span 2; grid-row: span 2`; "Download all" `.link-btn` — **built:** one synchronous anchor click per photo inside the user gesture, using the storage bucket's `?download=` parameter; Chrome asks once to allow multiple downloads). Then `grid 1fr 1fr` Who came (prose: "Sam +1, Priya, Alex …") and Thanks for bringing (`ItemIcon` rows, claimants right `.84rem --muted`). Then Playlist strip with "Open on Spotify ↗" when `spotifyPlaylistUrl`.
- "Share the memories" card → `.btn-ghost` "Share recap" moves under the espresso card (keeps `recordRecapShare`).
- `CreateYourOwnCta variant="sticky"` **mobile only** (same media rule as the guest page). Desktop uses the espresso card.
- Respect `guest_list_visible`: Who came already stripped server-side when hidden — keep that; the sentence then omits "{n} came"? No — headcount is never hidden (CLAUDE.md), keep the number, hide only names.

**Acceptance**
- [ ] `recap_viewed` once on mount; `recap_shared`, `recap_photo_added`, `cta_clicked` unchanged.
- [ ] Photo upload still refuses before `isPartyOver` (server rule).
- [ ] Hidden guest list: names absent from the payload, headcount present.
- [ ] 375px: single column, sticky CTA visible, photo grid 2-up.

---

## Phase B

### B1. `listOwnedParties` aggregates — `src/lib/host-auth.ts`, `parties/page.tsx`

Extend `OwnedParty` with `going_count: number`, `open_items: number`, `photo_count: number`. Two options; pick the RPC:
- **Preferred:** migration `0021_owned_parties_summary.sql` adding `public.owned_parties_summary(p_owner_id uuid) returns table(title, guest_slug, starts_at, going_count, open_items, photo_count)` — SECURITY DEFINER, `set search_path = ''`, EXECUTE to `service_role` only (same lockdown as `0002`/`0020`). `going_count = coalesce(sum(party_size) filter (where status='yes'),0)`, `open_items = count(items where qty_needed - coalesce(sum(claims.qty),0) > 0)`, `photo_count = count(photos)`. Never selects `host_token`.
- Alternative: three extra selects in `listOwnedParties` — fine at ≤200 parties but N+1-ish; only if the RPC is unwelcome.

Then A3's meta line renders "{when} · {going} going · {open} items open" / "{headcount} came · {photos} photos". Unit test: the RPC's column list matches `OwnedParty` keys (same file-reading pattern as `item-icon.test.ts`), plus an integration test seeding one party with 2 going + 1 open item.

### B2. Relative-day label — `src/lib/datetime.ts`

`formatRelativeDay(iso, now = new Date()): string | null` → "today" / "tomorrow" / "in 9 days" / "3 days ago" / null when `iso` null. UK tz like `formatWhen`. Unit tests in `test/unit/datetime.test.ts` (DST boundary, null, same-day). `HostDashboard.tsx` passes it as `whenRelative`; rail renders "{whenLabel} · {whenRelative}".

### B3. Host display name — **decided 14 Oct 2026: option 1, built** (`0022_host_name.sql`, `hostEditInput.host_name`, "Your name" in Party details, `PARTY_PUBLIC_COLUMNS`)

Today: `p/[slug]/page.tsx` derives `hostName` (first word of title) with fallback "The host"; used by `HostUpdates`, the day-one intro line, and the A4 composer avatar. Two options:
1. **Add `parties.host_name text null`** (migration `0021`/`0022`, additive; `hostEditInput.host_name = optionalText(60)`; add to `PARTY_PUBLIC_COLUMNS` — it's shown to guests by design; a "Your name" field in A4.5 Party details). Fallback to the title-derived name when null.
2. **Keep the derivation** and reword the day-one line to "The list started from the {Template} template…" so "Sam's started the list" never appears.

Recommendation: 1 — the create form can ask for it later, and the avatar/updates strip reads far better with a real name. Confirm before building.

### B4. Recap photo count on past parties

Folded into B1 (`photo_count`). Nothing separate.

### B5. Email template palette — `src/lib/email.ts`

Known remainder from the repo spec §9: templates still use the pre-redesign blue. Move to espresso/oatmeal tokens (`#24140d`, `#f2ede7`, `#b42a24` accents, Hanken Grotesk with system fallback). No logic change; snapshot the HTML in `test/unit/email.test.ts` if it isn't already.

---

## Shared notes for every item

- **Tokens:** all in `globals.css` `:root` already (`--card-tint` included). Don't add new colours; the only new literals are the espresso band gradient `#1f120c → #4a2e1f`, band eyebrow `#e8c9a3`, and `rgba(242,237,231,.92)` for the mobile tab bar — all already used on the landing/created mocks.
- **CSS organisation:** `globals.css` is already sectioned with `/* ---------- name ---------- */` comments; add `host-grid / host-rail / host-tabbar`, `created`, `signin`, `parties` blocks in that style. Delete superseded blocks (`.success*`, `.stat*`, `.host-head*`, `.needrow*` once unused) in the same PR that removes their markup — grep first.
- **No new dependencies.** The guest route is at 108 kB / host at 122 kB first-load; the parent spec's budget is 120 kB for guest routes.
- **Tests before behaviour changes**, then `npm run typecheck && npm test && npm run build && npm run check:secret-leak` (CLAUDE.md). Integration tests need local Supabase; record skips separately.
- **Migrations** (B1, B3) are additive and go through `deploy.yml`'s migrate-before-deploy; the old code must serve against the new schema.
- **Funnel:** no new events are needed in Phase A or B. Don't add any.

## Suggested PR sequence

1. A1 Created (small, self-contained; unblocks landing follow-up #1)
2. A2 Sign-in + A3 My parties (both tiny; A3 ships with the degraded meta line)
3. A4 Host dashboard — two PRs: (a) shell + rail + tab bar with panels moved verbatim, (b) panel restructures
4. A5 Recap
5. B2 relative day (no migration) → B1 aggregates (+migration) → B3 host name (after decision) → B5 email palette
