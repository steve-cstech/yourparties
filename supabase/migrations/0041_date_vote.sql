-- 0041_date_vote.sql — "Find the date": guests vote on a few dates before the host
-- fixes one.
--
-- date_options  the dates the host offers (two to six, checked in the app). One
--               moment once per party. `unique (id, party_id)` exists only so that
--               date_votes can reference the PAIR.
-- date_votes    one guest's tick on one option. The composite FK
--               (option_id, party_id) -> date_options (id, party_id) makes a vote
--               naming another party's option impossible in the database, on top of
--               the app's scoping by the server-derived party id. One tick per
--               option per guest token.
--
-- Rules (src/lib/date-vote.ts): voting is open while parties.starts_at is null and
-- an option is still ahead; picking writes starts_at from one option only while it
-- is null (the pickDate op), so two hosts can't both pick.
--
-- Additive only: two new tables the old code never reads, and two new event names.

create table public.date_options (
  id         uuid        primary key default gen_random_uuid(),
  party_id   uuid        not null references public.parties(id) on delete cascade,
  starts_at  timestamptz not null,
  created_at timestamptz not null default now(),
  unique (party_id, starts_at),
  unique (id, party_id)
);

create table public.date_votes (
  id          uuid        primary key default gen_random_uuid(),
  option_id   uuid        not null,
  party_id    uuid        not null references public.parties(id) on delete cascade,
  guest_token text        not null check (char_length(guest_token) <= 64),
  -- The voter's name as they typed it (the same 60-character rule as a claim's).
  guest_name  text        not null check (char_length(guest_name) between 1 and 60),
  created_at  timestamptz not null default now(),
  foreign key (option_id, party_id) references public.date_options (id, party_id) on delete cascade,
  unique (option_id, guest_token)
);
-- A guest's own votes on a party (setDateVotes, removeGuest) and the party's tally.
create index date_votes_party_guest_idx on public.date_votes (party_id, guest_token);

-- Default-deny like every table: RLS on, no policies, DML for service_role only.
alter table public.date_options enable row level security;
revoke all on public.date_options from public, anon, authenticated;
grant select, insert, update, delete on public.date_options to service_role;

alter table public.date_votes enable row level security;
revoke all on public.date_votes from public, anon, authenticated;
grant select, insert, update, delete on public.date_votes to service_role;

-- Two new funnel events: a guest's vote (date_voted) and the host's pick
-- (date_picked). The full list, re-stated from 0037 with the two added.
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
    'guest_claim_updated',
    'date_voted','date_picked'));
