# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(The host also has an Expo app in `mobile/`; guests only ever use the web. The web's design language is the one recorded here.)

## Users

- **Guests** (the majority of visitors): someone who has been sent one link, usually in a group chat, and opens it on their phone. No account, no app. Their job: say whether they're coming, pick something to bring, add a song, chip in, and afterwards see the recap and photos.
- **Hosts**: anyone organising a get-together, with no one group first. Friends' house parties and BBQs, families' kids' birthdays and Christmas, work leaving dos and Christmas dos. Their job: make one page, share one link, and see who's coming and what's covered without chasing anyone.

## Product Purpose

YourParties is a party page a host and their guests build together from one shareable link. The build exists to measure one thing: does a guest who lands on someone's party go on to create their own (guest→host conversion)? Every guest page is therefore also the product's best advert.

## Positioning

**Built together.** A group chat or a classic e-invite is the host's broadcast; a YourParties page is shaped by everyone: guests fill the bring list (split-aware, so quantities add up), the playlist and the photo wall. It's everyone's party, not just the host's. Guests need no app and no sign-up, which is what makes the "together" possible.

## Operating Context

- Guests arrive from WhatsApp/iMessage link previews, mostly on phones, often distracted or on the move.
- The party has a lifecycle: invitation → replies and claims build up → the day → the recap (photos, who came, the playlist), then optionally "host this again" a year later.
- Hosts pick an occasion when creating: BBQ, Birthday, House party, Dinner party, Bring a dish, Games night, Kids' party, Leaving do, Hen or stag, Christmas do, Bonfire night, or Custom. The occasion seeds the bring list.
- Most parties have no cover photo (creating one never asks for it).

## Capabilities and Constraints

- One link, no login for guests; host accounts are optional and exist only to recover lost host links.
- UK audience: en-GB copy, pounds (integer pence), UK occasions.
- Guest pages are server-rendered and must stay light (guest JS budget); they poll for live updates.
- Strong existing accessibility commitments (focus never dropped, always-mounted live regions, 44px targets, reduced motion, contrast pinned by tests in `test/unit/themes.test.ts` and the `css-*` tests).

## Brand Commitments

- **The domain yourparties.com is the only fixed asset.** Name styling, logo, palette, type and imagery are all open to change (confirmed 2026-11-22).
- No other binding voice or visual commitments. The current warm, plain British copy voice is incumbent, not binding.

### Design decisions (settled 2026-11-23)

Chosen by Steve during the landing-page review rounds. Treat them as settled: revisit only on purpose, not because a design checker flags them.

- **The cream page background stays.** `--bg: #f2ede7` is deliberate: the text colours are tuned and tested against it (`test/unit/themes.test.ts`), and the white invitation cards need the step from cream to white for their edges. The detector's `cream-palette` warning is expected and accepted.
- **The landing hero is light "paper", not a dark band.** Ink type on `--paper`, with a soft glow behind the cards. The only colour comes from the occasion-coloured invitation cards. The earlier espresso (brown) hero was rejected because it read as brown rather than premium. Near-black, Partiful-style, was considered and not chosen.
- **The landing's closing band is near-black** (`#171311 → #2a2420`), so the ask is the page's one dark moment. It is not brown.
- **Occasion colours are the colour system.** Each occasion has its own band colour (`OCCASION_COLOURS` in `src/lib/themes.ts`, mirrored by the `.occ--*` rules). Colour on a page comes from the party, not from decoration. The purple house-party band trips the detector's `ai-color-palette` warning; that is accepted.

Current but not yet settled:

- **Typeface:** Instrument Sans, with an Instrument Serif italic accent on a few heading words (#120). Reviews have flagged the italic accent as a fashionable choice; it hasn't been decided either way.
- **Brown elsewhere:** brown remains on invitations with no occasion and in a few small app details. That is left over from before these decisions, not a commitment.

## Evidence on Hand

- Landing hero photo: `public/landing/hero.jpg`.
- No testimonials, customer numbers, press or reviews exist. Do not invent any.

## Product Principles

1. **Everyone's party.** Design every guest surface so guests can see their own mark on it (their claim, their song, their face in who's coming), not just the host's details.
2. **The guest page is the advert.** If a guest page doesn't make someone want one, conversion can't happen. Invest there first.
3. **Earn the ask.** Ask a guest to host only after they've had a good moment (replied, claimed, seen the recap), never before.
4. **Zero friction for guests.** Nothing stands between a link tap and a reply: no app, no account, no wasted screen.
5. **Every occasion, every host.** It must feel right for a kids' birthday, a leaving do and a bonfire night alike.

## Accessibility & Inclusion

Keep the existing commitments recorded in CLAUDE.md (focus management, live regions, aria-disabled over disabled, press states, reduced motion and contrast preferences); contrast and interaction rules are pinned by unit tests.
