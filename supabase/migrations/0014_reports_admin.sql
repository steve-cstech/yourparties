-- 0014_reports_admin.sql — Phase 1E: reporting, takedowns, and the metrics page.
--
-- Two things:
--   1. `reports` — a guest-facing "report this party" path and the founder's queue.
--   2. `admin_metrics()` — the section-1 success table, computed in SQL.
--
-- The admin surface is gated in app code by an email allowlist (ADMIN_EMAILS, see
-- src/lib/admin.ts) rather than by a database role: the app reaches Postgres with the
-- one secret key, so there is no per-admin database identity to lean on. The RPC below
-- is SECURITY DEFINER and executable only by service_role, like the claim RPCs.

create table public.reports (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),

  -- ON DELETE SET NULL, with a slug/title snapshot alongside it: taking a party down
  -- must not erase the record of why. The report outlives the party it is about.
  party_id    uuid references public.parties(id) on delete set null,
  party_slug  text not null,
  party_title text not null,

  reason      text not null check (reason in ('spam', 'harassment', 'safety', 'other')),
  detail      text check (detail is null or length(detail) <= 1000),
  -- Kept for abuse triage only (one IP filing many reports). Not shown to anyone.
  reporter_ip text not null,

  status      text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  resolved_at timestamptz,
  resolution_note text check (resolution_note is null or length(resolution_note) <= 500)
);
create index reports_status_idx on public.reports (status, created_at desc);
create index reports_party_id_idx on public.reports (party_id);

alter table public.reports enable row level security; -- no policies => default-deny

-- New table: the schema-wide grant in 0001 only covered tables that existed then.
grant select, insert, update, delete on public.reports to service_role;

-- ---------------------------------------------------------------------------
-- The section-1 success table, in one round trip.
--
-- Bots, the party's own host and the demo party are excluded at WRITE time, so the
-- denominators here are already clean (see src/lib/analytics-sql.md). Everything is
-- read from the append-only `events` table, so deleting a party never rewrites the
-- history it contributed.
-- ---------------------------------------------------------------------------
create or replace function public.admin_metrics()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with viewers as (
    select guest_token, min(created_at) as first_viewed_at
    from public.events
    where name = 'guest_viewed' and guest_token is not null
    group by guest_token
  ),
  converters as (
    select distinct v.guest_token
    from public.events c
    join viewers v on v.guest_token = c.guest_token
    where c.name = 'guest_to_host_converted'
      and c.created_at <= v.first_viewed_at + interval '30 days'
  ),
  per_party as (
    select party_id, count(distinct guest_token) as n
    from public.events
    where name = 'guest_viewed' and guest_token is not null and party_id is not null
    group by party_id
  ),
  -- Participation is intersected with viewers on purpose: the metric is "viewers who
  -- went on to contribute", so a contributor we never saw view doesn't count.
  participants as (
    select count(distinct e.guest_token) as n
    from public.events e
    join viewers v on v.guest_token = e.guest_token
    where e.name in ('guest_rsvped', 'guest_claimed', 'song_added')
  ),
  party_counts as (
    select
      count(*) filter (where origin_party_id is not null) as attributed,
      count(*) filter (where origin_party_id is null)     as seeded
    from public.parties
  )
  select jsonb_build_object(
    'viewers',            (select count(*) from viewers),
    'converters',         (select count(*) from converters),
    'conversion_pct',     coalesce(round(100.0 * (select count(*) from converters)
                                / nullif((select count(*) from viewers), 0), 1), 0),
    'parties_created',    (select count(*) from public.parties),
    'guests_per_party',   coalesce((select round(avg(n), 2) from per_party), 0),
    'participants',       (select n from participants),
    'participation_pct',  coalesce(round(100.0 * (select n from participants)
                                / nullif((select count(*) from viewers), 0), 1), 0),
    'k_factor',           coalesce((select round(attributed::numeric / nullif(seeded, 0), 3) from party_counts), 0),
    'second_gen',         (select count(*)
                             from public.parties child
                             join public.parties origin on origin.id = child.origin_party_id
                            where origin.origin_party_id is not null),
    'open_reports',       (select count(*) from public.reports where status = 'open')
  );
$$;

-- Only the server role may call it (0010's default privileges already cover new
-- functions; this makes the intent explicit and survives a defaults change).
revoke all on function public.admin_metrics() from public, anon, authenticated;
grant execute on function public.admin_metrics() to service_role;
