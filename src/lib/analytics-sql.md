# Funnel / north-star / K-factor queries

Run these in the Supabase SQL editor. Bots and host views are already excluded at
**write time** (`guest_viewed` fires only from a real client effect, skips known bot
UAs, and skips the party's own host), so the denominators here are clean. The
demo party is excluded from every guest event, and parties remixed from it are
not attributed (`party_created.props.from_demo = true`).

## Funnel counts

```sql
select name, count(*) as n
from events
group by name
order by n desc;
```

## North-star: guest → host conversion rate

A guest counts as converted only if they have a recorded `guest_viewed` (so the
numerator is a strict subset of the denominator) and created their party within 30
days of that first view. Conversions are read from the append-only `events` table,
so deleting a party never rewrites history. Demo-party and host traffic is excluded
at write time from both sides (`src/lib/funnel.ts`).

```sql
with viewers as (
  select guest_token, min(created_at) as first_viewed_at
  from events
  where name = 'guest_viewed' and guest_token is not null
  group by guest_token
),
converters as (
  select distinct v.guest_token
  from events c
  join viewers v on v.guest_token = c.guest_token
  where c.name = 'guest_to_host_converted'
    and c.created_at <= v.first_viewed_at + interval '30 days'
)
select
  (select count(*) from converters)                                   as converted,
  (select count(*) from viewers)                                      as viewers,
  round(100.0 * (select count(*) from converters)
        / nullif((select count(*) from viewers), 0), 1)               as conversion_pct;
```

For a stable weekly number, restrict `viewers` to a mature cohort (first viewed
more than 30 days ago) so recent viewers who haven't had time to convert don't
drag the rate down:

```sql
-- add to the viewers CTE:
having min(created_at) < now() - interval '30 days'
```

**Gate:** proceed if `conversion_pct >= ~10` AND at least one second-generation party exists (below).

## Second-generation parties (a guest-created party that itself spawned another)

Each party's origin comes from its `party_created` event (events has no foreign keys, so
the edge outlives a deleted origin; `parties.origin_party_id` is `ON DELETE SET NULL`),
else from the party row. Only parties that still exist are counted; a parent may be gone.
Same as `admin_metrics()` (`0047`).

```sql
with created as (
  select distinct on (party_id) party_id, origin_party_id
  from events where name = 'party_created' and party_id is not null
  order by party_id, created_at
), origins as (
  select party_id as id, origin_party_id as origin_id from created
  union all
  select p.id, p.origin_party_id from parties p
  where not exists (select 1 from created c where c.party_id = p.id)
)
select count(*) as second_gen
from origins child
join parties live on live.id = child.id
join origins parent on parent.id = child.origin_id
where parent.origin_id is not null;
```

## Parties started from a party ("Your turn next")

A guest picking up a party its host passed on creates a party with `via = 'pass_on'`
in `party_created.props` (only when the pickup was honoured: see `passOnHonoured`
in `src/lib/parties.ts`; an unhonoured one logs as an ordinary remix). Pickups and
how many of them the new host let the old page link to:

```sql
select
  count(*)                                                     as pickups,
  count(*) filter (where p.continues_party_id is not null
                     and p.show_on_previous)                   as shown_on_old_page,
  count(*) filter (where e.props->>'is_origin_conversion' = 'true') as credited
from events e
left join parties p on p.id = e.party_id
where e.name = 'party_created'
  and e.props->>'via' = 'pass_on';
```

**The 30-day window:** a pickup is credited as a conversion by the usual remix rules
(`guest_to_host_converted`), but the north-star query above only counts a conversion
within 30 days of the guest's *first* `guest_viewed`. A guest who first opened the
party more than 30 days before picking up the next one counts here, toward "parties
started from a party", but not toward the stricter 30-day conversion figure. It
under-counts, never over-counts. To see how many pickups fall outside the window:

```sql
with first_view as (
  select guest_token, min(created_at) as first_viewed_at
  from events
  where name = 'guest_viewed' and guest_token is not null
  group by guest_token
)
select
  count(*) filter (where c.created_at <= v.first_viewed_at + interval '30 days') as within_30_days,
  count(*) filter (where c.created_at >  v.first_viewed_at + interval '30 days') as outside_30_days
from events pc
join events c on c.party_id = pc.party_id and c.name = 'guest_to_host_converted'
join first_view v on v.guest_token = c.guest_token
where pc.name = 'party_created'
  and pc.props->>'via' = 'pass_on';
```

## K-factor

```sql
-- children spawned per origin party
select origin_party_id, count(*) as children
from parties
where origin_party_id is not null
group by origin_party_id
order by children desc;

-- mean children per seeded (non-attributed) party, over parties that still exist,
-- each with the origin it was born with (from its party_created event, as above)
with created as (
  select distinct on (party_id) party_id, origin_party_id
  from events where name = 'party_created' and party_id is not null
  order by party_id, created_at
), live as (
  select p.id, case when c.party_id is not null then c.origin_party_id else p.origin_party_id end as origin_id
  from parties p left join created c on c.party_id = p.id
)
select
  (select count(*) from live where origin_id is not null)::float
  / nullif((select count(*) from live where origin_id is null), 0) as k_factor;
```

## Conversion latency (sanity-check the `seconds_from_first_view` instrumentation)

```sql
select
  round(avg((props->>'seconds_from_first_view')::numeric))   as avg_seconds,
  min((props->>'seconds_from_first_view')::numeric)          as min_seconds,
  max((props->>'seconds_from_first_view')::numeric)          as max_seconds
from events
where name = 'guest_to_host_converted'
  and props ? 'seconds_from_first_view';
```
