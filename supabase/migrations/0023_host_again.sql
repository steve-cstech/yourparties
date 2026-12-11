-- 0023: the opt-in "remind me next year" email for hosts.
--
-- 1. parties.remind_next_year: the owner's opt-in. Off by default; only the signed-in
--    owner can set it (hostSetRemindNextYear), because the email goes to the owner's
--    account address and a forwarded host link must not opt someone else in.
-- 2. email_sends learns the 'host_again' kind.
-- 3. The send-claim key is split in two. The recipient index from 0013 keys on
--    (kind, rsvp_id, announcement_id, santa_member_id) with no party_id. A host-again
--    row has all three ids null, so under that index the FIRST host-again send would
--    collide with every other party's ("already sent", forever). The recipient index
--    is rebuilt WHERE kind <> 'host_again' (identical for every existing kind) and
--    host-again gets its own one-per-party index. Senders don't use ON CONFLICT; they
--    catch 23505, which partial unique indexes raise just the same.
--
-- Additive: the live code never sets remind_next_year and never writes 'host_again',
-- so it serves unchanged against this schema while the new build deploys.

alter table public.parties
  add column remind_next_year boolean not null default false;

alter table public.email_sends drop constraint email_sends_kind_check;
alter table public.email_sends add constraint email_sends_kind_check
  check (kind in ('reminder','recap','announcement','santa','host_again'));

drop index public.email_sends_recipient_kind_ref_idx;
create unique index email_sends_recipient_kind_ref_idx on public.email_sends (
  kind,
  coalesce(rsvp_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(announcement_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(santa_member_id, '00000000-0000-0000-0000-000000000000'::uuid)
) where kind <> 'host_again';

create unique index email_sends_host_again_idx on public.email_sends (party_id)
  where kind = 'host_again';

-- 4. The "already hosted again?" check (runHostAgainBatch) and admin_metrics look up
--    party_created events by props->>'remix_of'; without this they scan every
--    party_created event.
create index events_remix_of_idx on public.events ((props->>'remix_of'))
  where name = 'party_created';

comment on table public.email_sends is
  'One row per email actually sent (or claimed before sending). Two partial unique indexes are the idempotency guard: (kind, rsvp_id, announcement_id, santa_member_id) for guest mail, and (party_id) for host_again. Insert first, and treat a duplicate-key error as "already sent".';
