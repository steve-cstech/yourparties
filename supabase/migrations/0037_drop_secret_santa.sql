-- 0037: drop the Secret Santa schema.
--
-- Stage 2 of the removal. The code stopped reading and writing all of this in the
-- release before (the feature's actions, ops, pages and emails are gone), so the
-- old code serving while this deploys is unaffected. Only test data ever existed.
--
-- What goes: santa_members (names, addresses, wishlists, pairings), the draw RPC and
-- the two trigger functions, parties.kind and the parties.santa_* columns,
-- email_sends.santa_member_id and its 'santa' kind, the secret_santa template key,
-- and the two santa event names with the rows that carry them.

-- 1. email_sends ---------------------------------------------------------------
-- Draw emails first: once santa_member_id is gone they would be keyed on kind alone
-- and collide with each other in the rebuilt index.
delete from public.email_sends where kind = 'santa';

-- The recipient index named santa_member_id; rebuild it without (0023's shape,
-- minus that column). Dropping the column would drop the index with it, so the
-- replacement is created in the same transaction.
drop index public.email_sends_recipient_kind_ref_idx;
alter table public.email_sends drop column santa_member_id; -- its index and FK go too
create unique index email_sends_recipient_kind_ref_idx on public.email_sends (
  kind,
  coalesce(rsvp_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(announcement_id, '00000000-0000-0000-0000-000000000000'::uuid)
) where kind <> 'host_again';

alter table public.email_sends drop constraint email_sends_kind_check;
alter table public.email_sends add constraint email_sends_kind_check
  check (kind in ('reminder','recap','announcement','host_again'));

comment on table public.email_sends is
  'One row per email actually sent (or claimed before sending). Three partial unique indexes are the idempotency guard: (kind, rsvp_id, announcement_id) for guest mail, (kind, party_id, recipient_email) for reminders and recaps so one address is mailed once per party even across runs, and (party_id) for host_again. Insert first, and treat a duplicate-key error as "already sent".';

-- 2. the draw and the members ----------------------------------------------------
drop function public.santa_apply_draw(uuid, uuid[], uuid[]);
drop table public.santa_members; -- its triggers, indexes and policies go with it
drop function public.santa_members_closed_after_draw();
drop function public.santa_members_email_change_resets_consent();

-- 3. parties ---------------------------------------------------------------------
alter table public.parties
  drop column kind,
  drop column santa_budget_pence,
  drop column santa_draw_at,
  drop column santa_drawn_at;

-- A party made from the retired template keeps its bring list; only the label goes.
update public.parties set template_key = 'custom' where template_key = 'secret_santa';
alter table public.parties drop constraint parties_template_key_check;
alter table public.parties add constraint parties_template_key_check check (template_key in (
  'bbq','birthday','bring_a_dish','house_party','dinner_party','games_night',
  'kids_party','leaving_do','hen_stag','christmas_do','bonfire_night',
  'custom'));

-- 4. events ----------------------------------------------------------------------
-- events is append-only history, and these rows are the one deliberate exception:
-- the names are leaving the CHECK, and they only ever described test parties.
delete from public.events where name in ('santa_joined', 'santa_drawn');

-- Same pattern as 0004/0005/0013/0015/0019/0020: re-list every remaining name.
alter table public.events drop constraint events_name_check;
alter table public.events add constraint events_name_check
  check (name in (
    'party_created','link_shared','guest_viewed','guest_claimed',
    'guest_unclaimed','guest_rsvped','song_added','cta_clicked',
    'guest_to_host_converted',
    'spotify_export_started','spotify_export_completed','spotify_export_failed',
    'calendar_added','recap_viewed','recap_shared','recap_photo_added',
    'host_signed_in','host_signin_failed',
    'item_icon_set',
    'guest_claim_updated'));
