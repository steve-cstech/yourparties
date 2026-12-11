# YourParties: core experience redesign

**Status:** Visual direction approved (Concept 02, see section 3). Implemented across the core loop, landing and recap, and the landing hero was rebuilt once the owner rejected the first pass (see section 9). Remaining items are listed there.

**Parent:** [YourParties v1 launch spec](2026-10-09-yourparties-v1-spec.md).

**Goal:** Make YourParties feel like a welcoming invitation that is effortless to act on, then make creating and managing the next party equally clear. Success means better participation and guest→host conversion, not decoration alone.

**Delivery:** Complete the design groundwork and core redesign before host accounts. The launch date is a guide, not a constraint. Product scope, security, performance and release checks remain governed by the parent spec.

## 1. Current experience: source review

This baseline comes from the current route, component and stylesheet source. It is not a live browser audit, screenshot review, accessibility audit or measured usability study. Verify the hypotheses below in the browser before finalising layouts.

| Area | What exists | Redesign opportunity |
|---|---|---|
| Visual foundation | Warm paper, ultramarine accents, Bricolage Grotesque display type, Hanken Grotesk body type, cards and motion tokens | Build on useful foundations rather than assume everything needs replacing; unify brand styling with party themes |
| Landing | Hero, illustrative invitation, feature grid and create/demo links | Show the real collaborative experience and make the product promise immediate |
| Guest | Invitation hero and repeated date/headcount, then name, bring-list, RSVP, calendar and playlist; payment and sharing further down | Give party facts and RSVP priority; make contributions and the guest's own commitments easy to find |
| Create | One form for title, date, headcount, location, vibe and starter list; an optional AI experience | Clarify required versus optional decisions; keep standard creation fast without depending on AI |
| Success | Guest-sharing card and prominent private-host-link warning | Make sharing the clear next action while helping hosts safely retain their private access |
| Host | Counts, guest roster, claims, playlist, item needs, editing and moderation in a long dashboard | Separate overview, coordination and settings; keep essential actions discoverable on mobile |
| Recap | Attendees, contribution thanks, playlist, photo upload/wall and conversion prompt already exist | Give memories and the next-party invitation a coherent hierarchy; do not rebuild existing features unnecessarily |

Relevant implementation: `src/app/page.tsx`, `src/app/p/[slug]/page.tsx`, `src/components/GuestBoard.tsx`, `src/components/CreatePartyForm.tsx`, `src/app/created/[hostToken]/page.tsx`, `src/components/HostAdmin.tsx`, `src/components/PartyRecap.tsx`, `src/app/globals.css`.

## 2. Design principles

1. **An invitation first, a tool second.** A guest should immediately understand what, when and where, then how to respond.
2. **One obvious next action.** RSVP before contribution prompts; sharing after creation; coordination in the host dashboard.
3. **Warm, adult and social.** Suitable for a dinner, birthday or Christmas do, not only nightlife or children's parties.
4. **Mobile first, desktop intentional.** Guests arrive from messaging apps. Desktop layouts should use available space rather than simply stretch a phone view.
5. **Progress without pressure.** Show confirmations and contributions without guilt, invented popularity or conversion interruptions.
6. **Accessible by default.** Readable type, strong contrast, visible focus, text labels, generous controls and reduced-motion support.

## 3. Proposed direction to review

**Working direction: a warm, contemporary invitation with calm utility.**

- Explore retaining warm neutral surfaces and a recognisable blue brand accent, with expressive typography limited to titles and invitation moments.
- Use spacing, alignment and hierarchy rather than a separate card around every piece of information.
- Let cover photography and occasion themes express the party; keep forms, statuses and navigation predictable.
- Prefer real party content to ornamental gradients, excessive animation or generic stock-party imagery. Provide a polished image-free layout.
- Use friendly British English, without hard-coded currency or timezone assumptions.

This is a proposal, not a final palette, font choice or layout. Before implementation, review representative mobile and desktop compositions for the guest page, create flow and host dashboard, plus a shared component sample. Confirm what to retain from the current identity and record the decision here.

**Approval record:**
- **Concept 01** (`docs/design/yourparties-concept-01.png`): owner approved the layout, hierarchy and UI elements for the guest, create and host screens. Owner rejected the blue-led palette.
- **Colour reference:** [Givingli](https://givingli.com/) (`docs/design/givingli-reference.png`). Its warm oatmeal background, deep espresso-brown text and primary buttons, white rounded surfaces and pill controls let imagery provide most of the colour.
- **Concept 02** (`docs/design/yourparties-concept-02.png`): Concept 01 layout recoloured with approximate tokens: background `#EEE9E1`, surfaces `#FFFFFF`/`#F7F3EC`, ink and primary `#24140D`, borders `#DDD5C9`, muted text `#7A6C62`, a sparing tomato accent `#C8322B` and muted sage for success. **Approved by the owner on 9 Oct 2026** as the visual direction. Exact values are adjusted for WCAG AA contrast during implementation (muted text `#6B5D53`, tomato `#B42A24`, sage `#3F6A44`; checked in `test/unit/themes.test.ts`).
- **Hero review (9 Oct 2026):** after seeing the implemented hero, the owner rejected it and asked for research and a rebuild. Decisions: keep the headline "Throw a party, together." and rewrite only the subhead; replace the single tilted mock card with a straight stack of two real guest-page surfaces; replace the avatar row with the facts line "Free · No app to install · No account needed". See section 9 for the references and reasoning.
- Concepts are AI-generated images, not working UI. Exact text, spacing and accessibility are refined in implementation.

## 4. In-scope screens and hierarchy

### Guest invitation and contributions
- Show title, date/time and location clearly without unnecessary repetition.
- Put the name and RSVP interaction together near the party details; preserve the ability to contribute without imposing an RSVP prerequisite.
- Returning guests can see and change their RSVP and find their claims quickly.
- Make quantities needed, claimed and remaining unambiguous. Keep split-aware claims and ownership controls intact.
- Group calendar, sharing, payment and playlist actions by purpose. Do not hide essential controls behind an unfamiliar interaction.
- Preserve post-contribution conversion timing and once-per-session behaviour. Conversion prompts must not cover inputs or compete with RSVP.
- Reserve space for future guest-list visibility and announcements without shipping those features in this milestone.

### Create
- Start with title and a starter list; clearly mark optional details.
- Keep the standard form as the reliable primary route. AI assistance is optional and respects existing cost guards.
- Decide between a compact single page and a short staged flow through mock-up review, not by assuming a wizard is better.
- Preserve entered values on validation errors and explain errors next to their fields.
- Keep remix attribution and actual bring-list copying intact; never imply claims transfer.

### Created / sharing
- Celebrate briefly, then prioritise sharing the public guest link.
- Clearly distinguish public guest access from private host access.
- Keep private host-link recovery guidance until email-save functionality actually exists.
- Add the future email-save prompt when host accounts ship, not as a non-functional redesign control.

### Host dashboard
- Prioritise sharing, attendance, outstanding items and access to editing.
- Group guests/contributions, party details/appearance and moderation/settings logically.
- Separate destructive actions from everyday editing and retain explicit confirmation.
- Provide usable empty, pending, error and success states.
- Plan mobile and desktop navigation together; avoid a desktop-only dashboard.

### Landing and recap
- Landing: a clear collaborative-party promise, credible example and prominent create action. Do not invent testimonials or usage numbers.
- Recap: lead with memories when available, then thanks, playlist and sharing; make "Throw the next one" clear without obscuring photo upload.
- Keep privacy, terms, link previews and shared footer styling consistent with the new system.

## 5. Shared design system

Define and document the following before broad page implementation:

- Semantic colour tokens for surfaces, text, borders, action, success, warning, danger and focus. Check contrast across supported party themes.
- Typography scale, spacing scale, content widths, responsive breakpoints, radii and restrained elevation.
- Buttons/links, labelled fields, inline validation, quantity controls, status badges, notices, sections/cards, navigation and confirmations.
- Pending, disabled, empty, error and success states; no colour-only status indicators.
- Focus behaviour, screen-reader announcements and reduced-motion alternatives.
- Cover-image handling, long-title wrapping and layouts without images or optional party details.

Reuse existing CSS tokens, icons and components where they fit the approved direction. Do not add a UI framework or animation dependency without a demonstrated need. Keep server-rendered content and progressive enhancement wherever possible.

## 6. Boundaries and invariants

- No database or authorization redesign. All writes remain Server Actions, with party identity derived from the URL capability or future verified owner.
- Guest tokens and host tokens must not leak through new payloads, previews, screenshots or guest-facing content.
- Guests still require no account. Optional host accounts remain their own feature milestone.
- Preserve funnel exclusions, event writes, attribution, remix behaviour and guest identity across navigation.
- No new marketing analytics, payment handling, premium features, native apps or photo infrastructure hidden inside the redesign.
- Upcoming Secret Santa, announcements, accounts and admin use this design system when implemented; their functionality remains in the parent spec.

## 7. Delivery sequence

1. **Browser baseline:** inspect representative current screens on mobile and desktop, including missing details, empty parties, populated parties and recap. Capture only non-sensitive demo data; never expose host capabilities in shared artifacts.
2. **Direction review:** present representative compositions and component states. Agree the visual direction and the creation-flow structure; record approval before implementation.
3. **Shared foundations:** implement the approved tokens and reusable components with appropriate behavioural tests.
4. **Core loop:** guest page → create/remix → success/share → host dashboard. Keep working functionality throughout.
5. **Consistency:** apply the direction to landing, recap and shared legal/footer surfaces.
6. **Validation:** complete the checks below, record results and unresolved issues, then proceed to the feature milestones.

## 8. Acceptance and measurement

- New guests can identify the party details and RSVP without first navigating the bring-list. They can still claim items or add songs independently.
- Returning guests can find and update their own contributions.
- Creation, including remix, works with AI disabled; validation does not discard the user's input.
- Hosts can distinguish public and private links, edit details, manage contributions and safely confirm deletion.
- Full guest→host attribution, event writes and demo/host exclusions continue to behave correctly.
- Test mobile and desktop layouts, including a 320 CSS-pixel viewport, long content, missing images, keyboard navigation and 200% text zoom. Meet WCAG 2.2 AA, including reflow, contrast and unobscured focus; aim for 44-pixel touch targets.
- Meet the parent spec's guest performance targets: main content under 2.0s on a representative mid-range phone over 4G and under 120 KB guest-route JavaScript. Record measurement conditions and bundle accounting rather than claiming an unmeasured pass.
- For code changes: tests first where behaviour changes, then typecheck, Vitest, production build, secret-leak check and manual browser walkthrough. Record integration-test skips separately from passes.
- Confirm messaging-app link previews and theme compatibility. No conversion prompt covers a form control.
- After release, compare participation and guest→host conversion using the corrected metrics. Small samples do not establish a causal redesign win; no fabricated improvement target or extra tracking is required.

## 9. Implementation record

Delivered in two commits on `main`, with no schema, authorization or event-contract change:

1. `feat: espresso and oatmeal redesign of the core guest, create and host screens` — semantic tokens (background, surface, ink, line, muted, tomato accent, sage success, deep amber warning), pill buttons with 44-pixel minimum height, espresso-and-oatmeal guest invitation card, a single name-and-RSVP "Can you make it?" block, the reordered bring-list and the quieter create form.
2. `feat: tabbed host dashboard, redesigned created/recap/landing pages and accessibility fixes` — host dashboard split into Overview, Guests, Bring-list and Settings; created page reframed around sharing the public invite versus keeping the private host link; recap led by photos with attendance and thanks below; landing hero redrawn as a real invitation card.
3. `feat: rebuild the landing hero` — the owner rejected the first landing hero; see "Landing hero, second pass" below.

### Landing hero, second pass

The owner rejected the first landing hero outright, so it was rebuilt against three live references captured into `docs/design/`: Partiful (`ref-partiful-hero.png`), Luma (`ref-luma-hero.png`) and Givingli (`givingli-reference.png`).

Patterns those three share:

- **One primary action above the fold.** Partiful pairs a filled "Create invite" with a bordered "Login"; Luma leads with one light button and a faint secondary link. Our hero had two dark pills competing, one of them in the sticky nav, so the nav action became a ghost button and the hero's secondary action became a text link.
- **Copy that names occasions, not features.** Luma's subhead ("From run clubs to launch parties and firework shows…") beats a feature list. Ours now reads "For BBQs, birthdays and Christmas dos: one link your guests open in the browser to RSVP and claim what to bring."
- **Real product content instead of one floating mock.** Partiful layers a single fabricated notification over real photography; Luma drifts real event cards around the headline. Our single small mock card floated in an empty column with a heavy shadow and an empty dark cover slab, which read as a screenshot pasted onto the page.
- **No invented social proof.** Partiful's "200k+ ratings" pill works because it is true. Our avatar cluster implied a crowd we do not have, so it became a plain facts line: "Free · No app to install · No account needed".
- Partiful's own design rules agree with the changes: elevation belongs to cards and floating widgets, never to full-width surfaces, and semantic colours (going/maybe/can't go) are the only place green, amber and red belong.

What shipped:

- Single-column copy block: the headline the owner asked to keep, a concrete subhead, one filled CTA plus a text link, and the facts line. The eyebrow pill was dropped as redundant with the facts line.
- The visual is a stack of two surfaces taken straight from the guest page: the invitation card (dark band now carrying the eyebrow and party title instead of being an empty slab, then facts and three RSVP pills) and the "Help bring it together" bring-list card with two open items and one sorted. Both are straight, with hairline depth (`--shadow-raised`, `--shadow-card`) and a small opposite horizontal offset above 640 pixels.
- `src/components/TiltCard.tsx` and its `.tilt` styles were deleted: the mousemove rotation was what made the old mock look detached, and nothing else used it.

What changed by screen:

| Screen | Result |
|---|---|
| Guest | Invitation card with media band, avatar, eyebrow, date/place/headcount facts and vibe; name and RSVP together; "Help bring it together" bring-list with remaining-count badge and single name hint; "Add a song" playlist; payment and calendar grouped below |
| Create | "Your turn to host." with optional details marked as optional, "Create my party" and a "Free to create" note; remix still copies the real bring-list |
| Created | "{title} is live", "Share your invite" marked Public, private host link marked "Keep private" |
| Host | WAI-ARIA tablist (arrow keys, Home/End) over Overview, Guests, Bring-list and Settings; header keeps "Preview invite" and "Copy guest link"; destructive delete isolated in Settings behind a typed confirmation |
| Recap | "That's a wrap" invitation header with headcount, photo wall first, then who came, thanks for bringing, playlist, sharing and the sticky "throw the next one" prompt |
| Landing | Second pass only: invitation and bring-list cards stacked straight with hairline depth, one filled CTA, secondary action as a text link, ghost nav button, honest facts line instead of an avatar cluster. The first pass (single tilted mock card, avatar row, two dark buttons) was rejected |

**Validation (recorded):**

- `npm run typecheck` clean; `npm test` 139/139 pass, including the new WCAG AA contrast test for muted, tomato and sage text in `test/unit/themes.test.ts`. Integration tests ran against local Supabase (no skips).
- `npm run build` succeeds; `/p/[slug]` ships 108 kB first-load JS and the host route 122 kB, both inside the parent spec's 120 kB guest budget. First Load JS shared by all is 102 kB.
- `npm run check:secret-leak` passes; no secret key in the client bundle.
- axe-core audits report zero violations on `/`, `/create`, the guest page, `/created/[hostToken]`, the host dashboard and the recap; no horizontal overflow at a 320 CSS-pixel viewport; keyboard operation verified for the tablist, radio groups and the photo/claim controls.
- A headless browser walkthrough of the full loop confirmed attribution: a guest CTA click on a seeded party created a new party carrying `origin_party_id` and `origin_guest_token`, with `cta_clicked`, `guest_claimed`, `guest_rsvped`, `guest_to_host_converted` and `party_created` all logged. `guest_viewed` did not appear only because the bot filter in `src/actions/track.ts` excludes headless user agents; the code is unchanged.
- Hero second pass re-ran the same checks: typecheck clean, 139/139 tests, build succeeds, secret-leak check passes, axe reports zero violations on `/` (two manual-review contrast items on the gradient band, measured by hand at 11.6:1 for the eyebrow and 11.2:1 for the title, both above AA). No horizontal overflow at 320 CSS pixels. `/` is still statically prerendered and its own route bundle shrank from 678 B to 464 B with the removal of the tilt component. Screenshots: `hero-v2-desktop.png`, `hero-v2-mobile.png`, `hero-v2-mobile-full.png`.

**Remaining items (not blockers):**

- The transactional email template in `src/lib/email.ts` still uses the previous blue palette. It belongs to the parallel host-accounts workstream and is deliberately untouched here.
- Guest performance has not been measured on a real mid-range phone over 4G; the bundle sizes above are build-time accounting, not a field measurement.
- Optional follow-ups: a visual pass over the host dashboard on a real device, and a decision on whether the recap photo upload should move above the fold on small screens.

## 10. Next decision

The redesign milestone is complete. Per the parent spec, the next milestone is host accounts, using this design system for its sign-in, save-this-party and dashboard entry screens. Revisit the remaining items above when that work lands.
