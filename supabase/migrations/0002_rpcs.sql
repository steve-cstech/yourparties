-- 0002_rpcs.sql — split-aware claim/unclaim RPCs.
-- SECURITY DEFINER so they run with table access regardless of RLS, but locked
-- down with `set search_path = ''` + fully schema-qualified names (guards against
-- the search_path-hijack footgun) and EXECUTE granted only to the secret-key role.
-- (Built-in functions/types still resolve under empty search_path because
-- pg_catalog is always searched implicitly.)

-- -------------------------------------------------------------------------
-- claim_item: atomically reserve p_qty of an item if enough remains.
-- Overclaim-proof at Read Committed via FOR UPDATE on the item row.
-- Returns: { ok, claim_id?, remaining, reason? }
-- -------------------------------------------------------------------------
create or replace function public.claim_item(
  p_item_id     uuid,
  p_party_id    uuid,
  p_guest_token text,
  p_guest_name  text,
  p_qty         int
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_qty_needed int;
  v_claimed    int;
  v_remaining  int;
  v_claim_id   uuid;
begin
  if p_qty is null or p_qty <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'bad_qty');
  end if;

  -- Lock the item row so concurrent callers serialise on this item.
  select qty_needed into v_qty_needed
  from public.items
  where id = p_item_id and party_id = p_party_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'item_not_found');
  end if;

  -- Compute remaining INSIDE the lock.
  select coalesce(sum(qty), 0) into v_claimed
  from public.claims
  where item_id = p_item_id;

  v_remaining := v_qty_needed - v_claimed;

  if v_remaining < p_qty then
    return jsonb_build_object('ok', false, 'reason', 'not_enough_left',
                              'remaining', v_remaining);
  end if;

  insert into public.claims (item_id, party_id, guest_token, guest_name, qty)
  values (p_item_id, p_party_id, p_guest_token, p_guest_name, p_qty)
  returning id into v_claim_id;

  return jsonb_build_object('ok', true, 'claim_id', v_claim_id,
                            'remaining', v_remaining - p_qty);
end;
$$;

-- -------------------------------------------------------------------------
-- unclaim_item: delete a claim. ALWAYS scoped to p_party_id (the caller re-derives
-- it from the slug / verified host_token — never trusts a client party_id), so a
-- claim_id from another party can never be deleted. Guests may delete only their
-- own (guest_token match); the host path (p_is_host = true) bypasses only the
-- ownership check, NOT the party scope, and must only be passed after server-side
-- host_token verification.
-- Returns: { ok, reason? }
-- -------------------------------------------------------------------------
create or replace function public.unclaim_item(
  p_claim_id    uuid,
  p_party_id    uuid,
  p_guest_token text,
  p_is_host     boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted int;
begin
  delete from public.claims
  where id = p_claim_id
    and party_id = p_party_id
    and (p_is_host or guest_token = p_guest_token);
  get diagnostics v_deleted = row_count;

  if v_deleted = 0 then
    return jsonb_build_object('ok', false, 'reason', 'not_found_or_not_owner');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Lock down who can call these: NOT the publishable/anon role.
-- Adjust the grantee if your sb_secret_ key authenticates as a role other than service_role.
revoke all on function public.claim_item(uuid, uuid, text, text, int)  from public;
revoke all on function public.unclaim_item(uuid, uuid, text, boolean)  from public;
grant execute on function public.claim_item(uuid, uuid, text, text, int) to service_role;
grant execute on function public.unclaim_item(uuid, uuid, text, boolean) to service_role;
