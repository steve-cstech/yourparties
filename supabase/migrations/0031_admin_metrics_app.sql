-- 0031: report app-made parties in their own admin_metrics bucket.
--
-- POST /api/app/v1/parties logs party_created with props.source = 'app'. Like an
-- assistant-made party, an app-only host has no host cookie in the phone's browser, so
-- their own taps on the guest link count as views and would read as low "human"
-- conversion. app_* reports those viewers apart and human_* now excludes them too.
--
-- admin_metrics() is 0026's full body plus the app bucket. No schema change.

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
  -- Emails that went out. A claim held back by an unsubscribe or a failed send is not
  -- one; a claim from before 0026 recorded no outcome and still counts, as it did.
  host_again as (
    select s.party_id, s.created_at
    from public.email_sends s
    where s.kind = 'host_again' and (s.outcome = 'sent' or s.outcome is null)
  ),
  agent_parties as (
    select distinct party_id
    from public.events
    where name = 'party_created' and props->>'source' = 'agent' and party_id is not null
  ),
  agent_viewers as (
    select distinct e.guest_token
    from public.events e
    join agent_parties a on a.party_id = e.party_id
    where e.name = 'guest_viewed' and e.guest_token is not null
  ),
  app_parties as (
    select distinct party_id
    from public.events
    where name = 'party_created' and props->>'source' = 'app' and party_id is not null
  ),
  app_viewers as (
    select distinct e.guest_token
    from public.events e
    join app_parties a on a.party_id = e.party_id
    where e.name = 'guest_viewed' and e.guest_token is not null
  ),
  -- Guest tokens are per party and a party has one source, so a viewer is in at
  -- most one of the three buckets.
  split as (
    select
      count(*) filter (where ag.guest_token is not null)                                                      as agent_viewers,
      count(*) filter (where ag.guest_token is not null and c.guest_token is not null)                       as agent_converters,
      count(*) filter (where ap.guest_token is not null)                                                      as app_viewers,
      count(*) filter (where ap.guest_token is not null and c.guest_token is not null)                       as app_converters,
      count(*) filter (where ag.guest_token is null and ap.guest_token is null)                               as human_viewers,
      count(*) filter (where ag.guest_token is null and ap.guest_token is null and c.guest_token is not null) as human_converters
    from viewers v
    left join agent_viewers ag on ag.guest_token = v.guest_token
    left join app_viewers   ap on ap.guest_token = v.guest_token
    left join converters    c  on c.guest_token  = v.guest_token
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
                                   and e.created_at <= h.created_at + interval '30 days')),
    'agent_parties',        (select count(*) from agent_parties),
    'agent_viewers',        (select agent_viewers from split),
    'agent_converters',     (select agent_converters from split),
    'agent_conversion_pct', coalesce((select round(100.0 * agent_converters / nullif(agent_viewers, 0), 1) from split), 0),
    'app_parties',          (select count(*) from app_parties),
    'app_viewers',          (select app_viewers from split),
    'app_converters',       (select app_converters from split),
    'app_conversion_pct',   coalesce((select round(100.0 * app_converters / nullif(app_viewers, 0), 1) from split), 0),
    'human_conversion_pct', coalesce((select round(100.0 * human_converters / nullif(human_viewers, 0), 1) from split), 0)
  );
$$;

revoke all on function public.admin_metrics() from public, anon, authenticated;
grant execute on function public.admin_metrics() to service_role;
