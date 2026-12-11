-- 0021_owned_parties_summary.sql — the My parties list in one round trip.
--
-- /parties shows, per owned party, who's going, how many bring-list items are
-- still open and how many photos are on the wall. Computing that in the app would
-- be three extra queries per party (N+1 at 200 parties), so it's one SECURITY
-- DEFINER function keyed strictly by owner id — the session-side capability. It
-- never selects host_token: the dashboard link from that page is session-based.
--
-- Additive: the old code keeps selecting the same three columns from parties
-- while Vercel builds. Same lockdown as 0002/0020: `set search_path = ''`,
-- schema-qualified names, EXECUTE only to service_role.
--
-- Column order is the OwnedParty contract — test/unit/owned-parties.test.ts reads
-- this file and asserts the list matches the TypeScript interface.

create or replace function public.owned_parties_summary(p_owner_id uuid)
returns table (
  title        text,
  guest_slug   text,
  starts_at    timestamptz,
  going_count  int,
  open_items   int,
  photo_count  int
)
language sql
security definer
set search_path = ''
stable
as $$
  select
    p.title,
    p.guest_slug,
    p.starts_at,
    coalesce((
      select sum(r.party_size)::int
      from public.rsvps r
      where r.party_id = p.id and r.status = 'yes'
    ), 0) as going_count,
    coalesce((
      select count(*)::int
      from public.items i
      where i.party_id = p.id
        and i.qty_needed - coalesce((
          select sum(c.qty) from public.claims c where c.item_id = i.id and c.party_id = p.id
        ), 0) > 0
    ), 0) as open_items,
    coalesce((
      select count(*)::int from public.photos ph where ph.party_id = p.id
    ), 0) as photo_count
  from public.parties p
  where p.owner_id = p_owner_id
  order by p.starts_at desc nulls last, p.created_at desc
  limit 200
$$;

revoke all on function public.owned_parties_summary(uuid) from public;
grant execute on function public.owned_parties_summary(uuid) to service_role;
