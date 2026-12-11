-- 0013_secret_santa.sql — Phase 1D: Secret Santa, the seasonal launch hook.
--
-- A Secret Santa is a party with kind = 'secret_santa'. It reuses everything a party
-- already has (RSVP, bring-list, playlist, recap) and adds one thing: a draw. Guests
-- join with a name and an optional email/wishlist; the host sets a budget and a draw
-- date, then runs the draw; each guest then sees ONLY the person they're buying for.
--
-- Two identity layers, deliberately:
--   guest_token  — the per-party browser cookie (yp_g_<slug>), so a returning guest
--                  is recognised with no sign-in at all.
--   member_token — a secret capability emailed as a backup link, so a guest who lost
--                  their cookie (new phone, cleared browser) can still see their draw.
-- The host can never read assignments: `assigned_to_id` is only ever selected by the
-- two queries that resolve a single member's own match (see src/lib/santa.ts), never
-- by the host dashboard's participant list.

alter table public.parties
  add column kind text not null default 'party' check (kind in ('party', 'secret_santa'));

-- Budget per gift, in integer pence (same money rule as cost_total_pence).
alter table public.parties
  add column santa_budget_pence int
  check (santa_budget_pence is null or (santa_budget_pence between 0 and 10000000));

-- Informational: shown to guests as "drawing on <date>". The host can run the draw
-- before this date; nothing auto-fires on it.
alter table public.parties add column santa_draw_at timestamptz;

create table public.santa_members (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  party_id       uuid not null references public.parties(id) on delete cascade,
  -- The joining browser's guest cookie. One membership per browser per party.
  guest_token    text not null,
  -- Secret capability for the emailed backup link. Stored in clear like guest_token
  -- (it is a read-your-own-match capability, and we must be able to re-send it).
  member_token   text not null unique,
  name           text not null check (length(name) between 1 and 60),
  -- Optional: the backup link's delivery address. Lower-cased by the app.
  email          text check (email is null or (email = lower(email) and length(email) <= 200)),
  -- Optional wishlist note, shown ONLY to whoever drew this member.
  wishlist       text check (wishlist is null or length(wishlist) <= 300),
  -- Who this member buys for. Null until the draw runs. Self-referencing and
  -- ON DELETE SET NULL: removing one member breaks one chain, it never deletes rows.
  assigned_to_id uuid references public.santa_members(id) on delete set null,
  unique (party_id, guest_token)
);
create index santa_members_party_id_idx on public.santa_members (party_id);
create index santa_members_assigned_to_idx on public.santa_members (assigned_to_id);

alter table public.santa_members enable row level security; -- no policies => default-deny

-- New table: the schema-wide grant in 0001 only covered tables that existed then.
grant select, insert, update, delete on public.santa_members to service_role;

-- Funnel: a Secret Santa is a strong source of new hosts, so its join and draw get
-- their own event names (same pattern as 0004/0005 — re-list every existing name).
alter table public.events drop constraint events_name_check;
alter table public.events add constraint events_name_check
  check (name in (
    'party_created','link_shared','guest_viewed','guest_claimed',
    'guest_unclaimed','guest_rsvped','song_added','cta_clicked',
    'guest_to_host_converted',
    'spotify_export_started','spotify_export_completed','spotify_export_failed',
    'calendar_added','recap_viewed','recap_shared','recap_photo_added',
    -- Secret Santa funnel additions
    'santa_joined','santa_drawn'));

-- ---------------------------------------------------------------------------
-- email_sends learns about Santa recipients.
--
-- Until now every send keyed on an RSVP (reminder/recap) or an announcement. A draw
-- email keys on a santa_member instead, so rsvp_id becomes nullable and the send log
-- gains a santa_member_id. The uniqueness key generalises to one expression over all
-- three recipient shapes, which keeps every existing guarantee intact:
--   reminder/recap : (kind, rsvp_id)
--   announcement   : (kind, rsvp_id, announcement_id)
--   santa          : (kind, santa_member_id)
-- (0012 already widened the kind CHECK to include 'santa'.)
-- ---------------------------------------------------------------------------
alter table public.email_sends alter column rsvp_id drop not null;
alter table public.email_sends
  add column santa_member_id uuid references public.santa_members(id) on delete cascade;
create index email_sends_santa_member_id_idx on public.email_sends (santa_member_id);

drop index public.email_sends_recipient_kind_ref_idx;
create unique index email_sends_recipient_kind_ref_idx on public.email_sends (
  kind,
  coalesce(rsvp_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(announcement_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(santa_member_id, '00000000-0000-0000-0000-000000000000'::uuid)
);
