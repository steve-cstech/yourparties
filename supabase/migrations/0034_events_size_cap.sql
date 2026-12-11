-- 0034: a size backstop on the append-only events table.
--
-- events is never cleaned out, and some of its writers are public, no-login actions
-- (src/actions/track.ts). Those check their arguments in the app; these CHECKs are
-- the backstop, so a future writer that forgets can't turn the table into free
-- storage for anyone with a party link. Real props are a few short keys (the largest,
-- party_created, is well under 1 KB), so 8 KB leaves room for an error message.
--
-- NOT VALID: existing rows are not rescanned (the table is large and append-only);
-- every new insert or update is checked. A refused insert fails inside logEvent,
-- which reports it and never breaks the user's action.

alter table public.events
  add constraint events_props_size check (octet_length(props::text) <= 8192) not valid;

alter table public.events
  add constraint events_guest_token_size check (guest_token is null or char_length(guest_token) <= 64) not valid;
