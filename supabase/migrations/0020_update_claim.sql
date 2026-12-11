-- 0020_update_claim.sql — quantity edits on a claim the guest already holds.
--
-- The redesigned guest board's edit row ("You're bringing … − n + Save") needs a
-- way to change a claim's qty that is NOT unclaim+claim: that would be two round
-- trips with a window where the item shows as open and another guest can take
-- the space. One RPC instead. It locks the item row first, like claim_item, and
-- only then the guest's own claim rows on it, so a resize can never over-claim
-- and two concurrent resizes can't deadlock.
--
-- The new UI holds at most one claim per guest per item; a guest with legacy
-- duplicate claims on one item (possible from the old UI) gets them folded
-- into the updated one. Their own rows are therefore excluded from the
-- availability check — counting them would wrongly reject a resize that the
-- consolidation itself makes room for.
--
-- Same lockdown as 0002_rpcs.sql: SECURITY DEFINER, `set search_path = ''`,
-- schema-qualified names, EXECUTE granted only to service_role, and ALWAYS
-- scoped to the server-derived p_party_id (never a client-supplied party id).

create or replace function public.update_claim(
  p_claim_id    uuid,
  p_party_id    uuid,
  p_guest_token text,
  p_qty         int
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item_id    uuid;
  v_qty_needed int;
  v_others     int;
  v_from_qty   int;
begin
  if p_qty is null or p_qty <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'bad_qty');
  end if;

  -- Unlocked lookup just to learn which item to lock; ownership is re-checked
  -- under the locks below.
  select item_id into v_item_id
  from public.claims
  where id = p_claim_id
    and party_id = p_party_id
    and guest_token = p_guest_token;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found_or_not_owner');
  end if;

  -- Item row first (the lock claim_item takes), so racing claims and resizes
  -- on this item serialise here.
  select qty_needed into v_qty_needed
  from public.items
  where id = v_item_id and party_id = p_party_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'item_not_found');
  end if;

  -- Then this guest's rows on the item. The claim may have been unclaimed
  -- between the lookup and the lock, so it must still be among them.
  perform 1
  from public.claims
  where item_id = v_item_id
    and party_id = p_party_id
    and guest_token = p_guest_token
  order by id
  for update;

  select coalesce(sum(qty), 0) into v_from_qty
  from public.claims
  where item_id = v_item_id
    and party_id = p_party_id
    and guest_token = p_guest_token;

  if not exists (
    select 1 from public.claims
    where id = p_claim_id and item_id = v_item_id and guest_token = p_guest_token
  ) then
    return jsonb_build_object('ok', false, 'reason', 'not_found_or_not_owner');
  end if;

  -- Other guests' claims only (guest_token is NOT NULL on claims). This
  -- token's other rows on the item are deleted below, folded into p_claim_id.
  select coalesce(sum(qty), 0) into v_others
  from public.claims
  where item_id = v_item_id
    and guest_token <> p_guest_token;

  if v_qty_needed - v_others < p_qty then
    return jsonb_build_object('ok', false, 'reason', 'not_enough_left',
                              'remaining', v_qty_needed - v_others);
  end if;

  update public.claims set qty = p_qty where id = p_claim_id;

  -- Fold legacy duplicates (the old UI let a guest claim the same item twice):
  -- the guest is left with exactly one row on this item.
  delete from public.claims
  where item_id = v_item_id
    and party_id = p_party_id
    and guest_token = p_guest_token
    and id <> p_claim_id;

  -- item_id and from_qty (the guest's total before the edit) feed the funnel
  -- event, read under the same locks as the write.
  return jsonb_build_object('ok', true, 'remaining', v_qty_needed - v_others - p_qty,
                            'item_id', v_item_id, 'from_qty', v_from_qty);
end;
$$;

revoke all on function public.update_claim(uuid, uuid, text, int) from public;
grant execute on function public.update_claim(uuid, uuid, text, int) to service_role;

-- Funnel: a quantity edit is a distinct, measurable refinement behaviour
-- (guests who right-size their claims are engaged, not drive-by claimers).
-- Same pattern as 0004/0005/0013/0015/0019 — re-list every existing name.
alter table public.events drop constraint events_name_check;
alter table public.events add constraint events_name_check
  check (name in (
    'party_created','link_shared','guest_viewed','guest_claimed',
    'guest_unclaimed','guest_rsvped','song_added','cta_clicked',
    'guest_to_host_converted',
    'spotify_export_started','spotify_export_completed','spotify_export_failed',
    'calendar_added','recap_viewed','recap_shared','recap_photo_added',
    'santa_joined','santa_drawn',
    'host_signed_in','host_signin_failed',
    'item_icon_set',
    -- Quantity edit on a claim the guest already holds (0020_update_claim.sql)
    'guest_claim_updated'));
