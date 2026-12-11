-- 0044: /admin's "Where new hosts came from".
--
-- party_created over the last 30 days, bucketed by how its host found us:
--   'from a party'  a remix of a real party (remix_of set, not the demo): a guest who
--                   converted, an owner hosting again, or a pass-on pickup
--   'app'           made in the native app        (props.source = 'app')
--   'assistant'     made through the assistant API (props.source = 'agent')
--   <ref>           the web form's campaign tag or referring site (props.ref,
--                   host-source.ts; lower-case [a-z0-9.-], at most 40 characters)
--   'direct'        none of the above
-- Additive: a new function only; admin_metrics() is untouched.

create or replace function public.admin_host_sources()
returns table (source text, parties bigint)
language sql
security definer
set search_path = ''
as $$
  select bucket as source, count(*) as parties
  from (
    select case
      when props->>'remix_of' is not null and coalesce((props->>'from_demo')::boolean, false) = false
        then 'from a party'
      when props->>'source' = 'app' then 'app'
      when props->>'source' = 'agent' then 'assistant'
      when props->>'ref' is not null then props->>'ref'
      else 'direct'
    end as bucket
    from public.events
    where name = 'party_created' and created_at > now() - interval '30 days'
  ) b
  group by bucket
  order by parties desc, source;
$$;

revoke all on function public.admin_host_sources() from public, anon, authenticated;
grant execute on function public.admin_host_sources() to service_role;
