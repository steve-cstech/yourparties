-- Changing a party's time zone keeps the TYPED time and moves the real moment ("it's
-- 8pm in Barcelona"): the party's starts_at and every offered date (date_options) are
-- re-read as the same wall-clock time in the new zone. All of it happens here, in one
-- transaction, so a failure part-way can't leave the zone saved with some dates
-- still on the old one, and the update is conditional on the zone the caller read, so
-- two saves racing from a stale read can't convert the same dates twice (the second
-- finds the zone already changed and returns false).
--
-- p_from is the party's saved time_zone as read (null = Europe/London, 0042).
-- Same lockdown as 0002/0020/0039: SECURITY DEFINER, `set search_path = ''`,
-- EXECUTE only to service_role, and ALWAYS scoped to the server-derived p_party_id.
-- Returns true when the zone was changed, false when the party isn't there or its zone
-- was no longer p_from.
create or replace function public.set_party_time_zone(
  p_party_id uuid,
  p_from     text,
  p_to       text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from text := coalesce(p_from, 'Europe/London');
begin
  if p_to is null or char_length(p_to) not between 1 and 64 then
    return false;
  end if;

  update public.parties
     set time_zone = p_to,
         starts_at = case
           when starts_at is null then null
           else (starts_at at time zone v_from) at time zone p_to
         end
   where id = p_party_id
     and time_zone is not distinct from p_from;
  if not found then
    return false;
  end if;

  update public.date_options
     set starts_at = (starts_at at time zone v_from) at time zone p_to
   where party_id = p_party_id;

  return true;
end;
$$;

revoke all on function public.set_party_time_zone(uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_party_time_zone(uuid, text, text) to service_role;
