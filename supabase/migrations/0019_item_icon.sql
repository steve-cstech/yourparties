-- 0019_item_icon.sql — host-chosen bring-list icons.
--
-- Nullable with no backfill: null means "use the icon guessed from the item name"
-- (src/lib/item-icons.ts), so every existing item keeps its current look and the
-- old code serves fine against the new schema.
--
-- The CHECK list here must equal ITEM_ICON_KEYS in src/lib/item-icons.ts — a unit
-- test reads this file and asserts the two match, because a key that exists in
-- one and not the other is a silent write failure on the host's icon picker.

alter table public.items
  add column icon text
  check (icon is null or icon in (
    'leaf','burger','sausage','bread','plate','cake','glass','bottle',
    'ice','flame','dice','gift','balloon'));

-- Funnel: did the host keep the guessed icon or override it? That is the only
-- way to learn whether the name→icon regex rules are any good (prune the rules
-- nobody overrides). Host-side telemetry only, so it can never enter a guest
-- denominator. Same pattern as 0004/0005/0013/0015 — re-list every existing name
-- plus the new one.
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
    -- Host-chosen bring-list icon (0019)
    'item_icon_set'));
