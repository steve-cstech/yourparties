-- 0040_pass_on.sql — "Your turn next": a host hands the next party on to a guest.
--
-- pass_on_at         set when the OLD party's host taps "Pass it on" (null = off).
--                    A /create?from=<slug>&via=pass_on pickup is honoured only while
--                    it is set and the party is over (passOnHonoured, parties.ts).
-- continues_party_id on the NEW party: the party it was picked up from. ON DELETE
--                    SET NULL, so deleting the old party never deletes the new one;
--                    the old host's "remove it for good" also sets it null.
-- show_on_previous   the NEW host's consent for the old party's page to link to this
--                    one ("Sam is hosting the next one"). Off unless they leave the
--                    tick box ticked.
--
-- Additive only: every column is nullable or has a default, so the old code serves
-- against this schema unchanged. No new event name (a pickup logs party_created with
-- via 'pass_on'), no admin_metrics change.

alter table public.parties
  add column pass_on_at timestamptz null,
  add column continues_party_id uuid null references public.parties(id) on delete set null,
  add column show_on_previous boolean not null default false,
  add constraint parties_continues_not_self check (continues_party_id is distinct from id);

-- getNextParty: the earliest party continuing this one.
create index parties_continues_party_idx
  on public.parties (continues_party_id, created_at)
  where continues_party_id is not null;
