-- 0001_init.sql — YourParties validation MVP schema
-- Tables + constraints + RLS default-deny. No anon policies anywhere:
-- the server-only sb_secret_ key bypasses RLS by design, so an accidental
-- publishable/anon-key leak can read/write nothing.
--
-- gen_random_uuid() is built into Postgres 13+ (no extension needed on Supabase).

-- =========================================================================
-- parties — one row per party; two independent capability secrets on the row
-- =========================================================================
create table public.parties (
  id                 uuid primary key default gen_random_uuid(),
  created_at         timestamptz not null default now(),

  -- public capability: lives in the shareable URL. Unguessable but not secret.
  guest_slug         text unique not null,
  -- secret admin capability. NEVER in any guest-facing payload/HTML/OG.
  host_token         text unique not null,

  title              text not null,
  starts_at          timestamptz,
  location_text      text,
  headcount_est      int,
  vibe               text,

  template_key       text check (template_key in ('bbq','birthday','bring_a_dish','custom')),
  payment_url        text,  -- host-pasted; validated to https + allowlist before store

  -- viral attribution edge. ON DELETE SET NULL (NOT cascade): deleting the
  -- origin party must never delete the parties it spawned.
  origin_party_id    uuid references public.parties(id) on delete set null,
  origin_guest_token text   -- the converting guest's token; cross-party secret, never guest-exposed
);

-- =========================================================================
-- items — the bring-list. Splitting model: NO denormalised counter.
-- remaining = qty_needed - SUM(claims.qty), computed live (see 0002_rpcs.sql).
-- =========================================================================
create table public.items (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  party_id    uuid not null references public.parties(id) on delete cascade,
  name        text not null,
  qty_needed  int  not null default 1 check (qty_needed >= 0),
  sort        int  not null default 0
);
create index items_party_id_idx on public.items (party_id);

-- =========================================================================
-- claims — one row per (partial) claim
-- =========================================================================
create table public.claims (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  item_id     uuid not null references public.items(id)   on delete cascade,
  party_id    uuid not null references public.parties(id) on delete cascade, -- denormalised for scoping
  guest_token text not null,            -- ownership key (matches the per-party cookie)
  guest_name  text not null,
  qty         int  not null check (qty > 0)
);
create index claims_item_id_idx  on public.claims (item_id);
create index claims_party_id_idx on public.claims (party_id);

-- =========================================================================
-- rsvps — one per guest per party (upsert via the UNIQUE constraint)
-- =========================================================================
create table public.rsvps (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  party_id    uuid not null references public.parties(id) on delete cascade,
  guest_token text not null,
  guest_name  text not null,
  status      text not null check (status in ('yes','no','maybe')),
  party_size  int  not null default 1 check (party_size >= 0),
  unique (party_id, guest_token)
);
create index rsvps_party_id_idx on public.rsvps (party_id);

-- =========================================================================
-- songs — plain-text playlist, append-only
-- =========================================================================
create table public.songs (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  party_id      uuid not null references public.parties(id) on delete cascade,
  title         text not null,
  artist        text,
  added_by_name text,
  guest_token   text   -- owner can delete own; host can delete any
);
create index songs_party_id_idx on public.songs (party_id);

-- =========================================================================
-- events — append-only funnel store, written server-side only.
-- NOTE: no FK on party_id / origin_party_id (deliberate) so deleting a party
-- never erases its funnel history. Soft references only.
-- =========================================================================
create table public.events (
  id              bigint generated always as identity primary key,
  created_at      timestamptz not null default now(),
  name            text not null check (name in (
                    'party_created','link_shared','guest_viewed','guest_claimed',
                    'guest_unclaimed','guest_rsvped','song_added','cta_clicked',
                    'guest_to_host_converted')),
  party_id        uuid,
  guest_token     text,
  origin_party_id uuid,
  props           jsonb not null default '{}'
);
create index events_name_idx        on public.events (name);
create index events_party_id_idx    on public.events (party_id);
create index events_guest_token_idx on public.events (guest_token);
create index events_origin_idx      on public.events (origin_party_id);

-- =========================================================================
-- RLS: enable on every table with NO policies => default-deny for the
-- publishable/anon key. The server-only secret key bypasses RLS by design.
-- =========================================================================
alter table public.parties enable row level security;
alter table public.items   enable row level security;
alter table public.claims  enable row level security;
alter table public.rsvps   enable row level security;
alter table public.songs   enable row level security;
alter table public.events  enable row level security;

-- =========================================================================
-- Grants: the app reaches Postgres ONLY via the secret key (service_role).
-- Recent Supabase does not grant DML on new tables by default, so grant it
-- explicitly to service_role. anon/authenticated get nothing — combined with
-- RLS default-deny, that double-locks the publishable/anon key out of the data.
-- =========================================================================
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
