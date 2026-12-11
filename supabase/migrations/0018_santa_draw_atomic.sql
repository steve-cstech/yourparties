-- 0018_santa_draw_atomic.sql — the Secret Santa draw applies all-or-nothing, and
-- closes the party to new members once it has run.
--
-- Before this, the draw was a per-row PostgREST update loop behind an app-side
-- "already drawn?" read. A failure mid-loop stranded the party half-drawn, and two
-- concurrent draws could each win some rows (every update was guarded only by
-- `assigned_to_id is null`), leaving a non-permutation: two people buying for one,
-- someone buying for nobody. Joining after the draw was also allowed, and the new
-- member was never matched.
--
-- Now:
--   parties.santa_drawn_at  — the single source of truth for "drawn".
--   santa_apply_draw(...)   — one transaction: lock the party, check the member set
--                             still matches what the app drew from, validate the
--                             derangement in SQL, write every assignment, stamp the
--                             party. The derangement itself is still computed by the
--                             unit-tested src/lib/santa-draw.ts; the DB only refuses
--                             anything that isn't one.
--   santa_members trigger   — refuses a new member once santa_drawn_at is set.

alter table public.parties add column santa_drawn_at timestamptz;

-- Backfill: any party with at least one assignment counts as drawn. That is the safe
-- default for a party the old loop left half-drawn: nobody's match (which they may
-- already have seen) can change. Such parties, and any non-permutation left by two
-- racing old draws, need a manual fix (talk to the host; clear and re-draw only if
-- nobody has been told), so the migration names them in a WARNING.
update public.parties p
   set santa_drawn_at = now()
 where exists (
   select 1 from public.santa_members m
    where m.party_id = p.id and m.assigned_to_id is not null
 );

do $$
declare
  v_slugs text;
begin
  select string_agg(guest_slug, ', ') into v_slugs
  from (
    select p.guest_slug
      from public.parties p
      join public.santa_members m on m.party_id = p.id
     where p.santa_drawn_at is not null
     group by p.guest_slug
    having count(*) filter (where m.assigned_to_id is null) > 0                -- half-drawn
        or count(distinct m.assigned_to_id) <> count(m.assigned_to_id)          -- duplicate target
  ) broken;
  if v_slugs is not null then
    raise warning 'santa parties needing a manual fix (half-drawn or non-permutation): %', v_slugs;
  end if;
end;
$$;

-- -------------------------------------------------------------------------
-- santa_apply_draw: write a precomputed derangement atomically.
-- p_member_ids[i] buys for p_assigned_ids[i]. p_party_id is server-derived (the
-- caller has already passed the host guard), and every write is scoped to it.
-- Returns: { ok, count?, reason? } with reason in
--   not_found | already_drawn | members_changed | invalid
-- -------------------------------------------------------------------------
create or replace function public.santa_apply_draw(
  p_party_id     uuid,
  p_member_ids   uuid[],
  p_assigned_ids uuid[]
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_drawn_at timestamptz;
  v_current  uuid[];
  v_members  uuid[];
  v_assigned uuid[];
  v_count    int;
begin
  -- Lock the party row: a second draw waits here and then sees already_drawn, and a
  -- racing join's FOR SHARE (trigger below) waits for this transaction to finish.
  -- NO KEY UPDATE, not UPDATE: it still conflicts with both of those, but not with the
  -- FOR KEY SHARE every FK insert takes, so RSVPs, claims and songs on this party
  -- aren't held up by a draw.
  select santa_drawn_at into v_drawn_at
  from public.parties
  where id = p_party_id and kind = 'secret_santa'
  for no key update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_drawn_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'already_drawn');
  end if;

  -- Read the members AFTER taking the lock (a fresh snapshot under READ COMMITTED),
  -- so a join that committed while we waited is seen here.
  select coalesce(array_agg(id order by id), '{}') into v_current
  from public.santa_members
  where party_id = p_party_id;

  select coalesce(array_agg(x order by x), '{}') into v_members
  from unnest(p_member_ids) as t(x);

  if v_members is distinct from v_current then
    return jsonb_build_object('ok', false, 'reason', 'members_changed');
  end if;

  -- Defence in depth: refuse anything that is not a derangement of exactly these
  -- members. Both arrays sorting equal to the (distinct) member set also rules out a
  -- duplicate target, a foreign id and a length mismatch.
  select coalesce(array_agg(x order by x), '{}') into v_assigned
  from unnest(p_assigned_ids) as t(x);

  if cardinality(p_member_ids) < 2
     or v_assigned is distinct from v_current
     or exists (
       select 1 from unnest(p_member_ids, p_assigned_ids) as a(member, assigned)
        where a.member = a.assigned
     ) then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  update public.santa_members m
     set assigned_to_id = a.assigned
    from unnest(p_member_ids, p_assigned_ids) as a(member, assigned)
   where m.id = a.member
     and m.party_id = p_party_id;
  get diagnostics v_count = row_count;

  update public.parties set santa_drawn_at = now() where id = p_party_id;

  return jsonb_build_object('ok', true, 'count', v_count);
end;
$$;

revoke all on function public.santa_apply_draw(uuid, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.santa_apply_draw(uuid, uuid[], uuid[]) to service_role;

-- -------------------------------------------------------------------------
-- Close joins after the draw. FOR SHARE conflicts with the draw's FOR NO KEY UPDATE, so a
-- join racing a draw waits for it, then re-checks santa_drawn_at against the
-- committed row and is refused. A join that commits first is seen by the draw's
-- member read, which returns members_changed. Share locks don't conflict with each
-- other, so concurrent joins don't serialise. Updates by existing members are
-- untouched (insert-only trigger).
-- -------------------------------------------------------------------------
create or replace function public.santa_members_closed_after_draw()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform 1
    from public.parties
   where id = new.party_id
     and santa_drawn_at is null
     for share;
  if not found then
    raise exception 'santa_draw_closed' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.santa_members_closed_after_draw() from public, anon, authenticated;

create trigger santa_members_closed_after_draw
  before insert on public.santa_members
  for each row execute function public.santa_members_closed_after_draw();
