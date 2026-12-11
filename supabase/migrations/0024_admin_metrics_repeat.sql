-- 0024: repeat-hosting numbers on /admin.
--
-- The full admin_metrics() body from 0014, unchanged, plus three informational keys:
--   repeat_host_pct      : accounts with 2+ parties over accounts with any. A FLOOR:
--                          anonymous hosts' repeats are invisible, since nothing links
--                          two of their parties.
--   host_again_sent      : host-again emails claimed in email_sends.
--   host_again_converted : of those, how many were followed within 30 days by a
--                          party_created event whose props.remix_of is the emailed party
--                          and that came from the host (via=host_again or own_remix), so
--                          a guest remixing the party in that month doesn't count.
-- Additive: the live code reads only the keys it knows, so the extra keys are ignored
-- until the new build lands.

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
  ),
  owners as (
    select owner_id, count(*) as n
    from public.parties
    where owner_id is not null
    group by owner_id
  ),
  host_again as (
    select s.party_id, s.created_at
    from public.email_sends s
    where s.kind = 'host_again'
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
    'open_reports',       (select count(*) from public.reports where status = 'open'),
    'repeat_host_pct',    coalesce(round(100.0 * (select count(*) from owners where n >= 2)
                                / nullif((select count(*) from owners), 0), 1), 0),
    'host_again_sent',    (select count(*) from host_again),
    'host_again_converted', (select count(*)
                               from host_again h
                              where exists (
                                select 1 from public.events e
                                 where e.name = 'party_created'
                                   and e.props->>'remix_of' = h.party_id::text
                                   -- The host coming back, not a guest converting:
                                   -- the email's link, or a remix by the origin host.
                                   and (e.props->>'via' = 'host_again'
                                        or e.props->>'own_remix' = 'true')
                                   and e.created_at >= h.created_at
                                   and e.created_at <= h.created_at + interval '30 days'))
  );
$$;

revoke all on function public.admin_metrics() from public, anon, authenticated;
grant execute on function public.admin_metrics() to service_role;
