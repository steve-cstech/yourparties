-- 0039_enough.sql — "Have we got enough?": amounts that follow the headcount, and
-- guests' food needs.
--
-- Additive only (the old code serves against this schema while Vercel builds):
-- three nullable/defaulted columns and one new RPC.
--
--  * items.per_guests — the host's rule "one for every N guests". null = no rule.
--    The host is shown a proposed amount (src/lib/enough.ts) and taps to accept;
--    nothing here changes an amount on its own.
--  * items.covers — which food need an item is there for ("Vegetarian option"),
--    set when the host adds one from the food-needs summary. null = an ordinary item.
--  * rsvps.dietary — the needs a guest ticked when replying. Host-only: never on a
--    guest-facing view-model.
--
-- The eight keys are DIETARY_KEYS in src/lib/dietary.ts; test/unit/dietary.test.ts
-- reads both CHECKs below back and fails if either list drifts from it.

alter table public.items
  add column per_guests int null
    constraint items_per_guests_check check (per_guests between 1 and 1000),
  add column covers text null
    constraint items_covers_check check (covers in (
      'vegetarian','vegan','gluten_free','dairy_free',
      'nut_allergy','halal','kosher','no_alcohol'));

alter table public.rsvps
  add column dietary text[] not null default '{}'
    constraint rsvps_dietary_check check (dietary <@ array[
      'vegetarian','vegan','gluten_free','dairy_free',
      'nut_allergy','halal','kosher','no_alcohol']::text[]);

-- -------------------------------------------------------------------------
-- set_item_qty: the host sets an item's amount (and optionally its rule).
--
-- Never below what guests have already claimed: qty_needed becomes
-- greatest(p_qty, SUM(claims.qty)), computed under the same item-row lock
-- claim_item and update_claim take (0002/0020), so a claim racing a shrink can
-- never leave the item over-claimed — whichever commits first, the other sees it.
--
-- p_set_rule = false leaves per_guests as it is (an amount edit); true writes
-- p_per_guests, where null clears the rule.
--
-- Same lockdown as 0002/0020: SECURITY DEFINER, `set search_path = ''`,
-- schema-qualified names, EXECUTE only to service_role, and ALWAYS scoped to the
-- server-derived p_party_id, so an item id from another party matches nothing.
-- Returns: { ok, qty_needed?, claimed?, reason? }
-- -------------------------------------------------------------------------
create or replace function public.set_item_qty(
  p_item_id    uuid,
  p_party_id   uuid,
  p_qty        int,
  p_per_guests int,
  p_set_rule   boolean
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claimed int;
  v_qty     int;
begin
  if p_qty is null or p_qty < 0 then
    return jsonb_build_object('ok', false, 'reason', 'bad_qty');
  end if;

  if coalesce(p_set_rule, false) and p_per_guests is not null
     and (p_per_guests < 1 or p_per_guests > 1000) then
    return jsonb_build_object('ok', false, 'reason', 'bad_rule');
  end if;

  -- Lock the item row so concurrent claims and edits on this item serialise.
  perform 1
  from public.items
  where id = p_item_id and party_id = p_party_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'item_not_found');
  end if;

  select coalesce(sum(qty), 0) into v_claimed
  from public.claims
  where item_id = p_item_id;

  v_qty := greatest(p_qty, v_claimed);

  update public.items
  set qty_needed = v_qty,
      per_guests = case when coalesce(p_set_rule, false) then p_per_guests else per_guests end
  where id = p_item_id and party_id = p_party_id;

  return jsonb_build_object('ok', true, 'qty_needed', v_qty, 'claimed', v_claimed);
end;
$$;

revoke all on function public.set_item_qty(uuid, uuid, int, int, boolean) from public, anon, authenticated;
grant execute on function public.set_item_qty(uuid, uuid, int, int, boolean) to service_role;
