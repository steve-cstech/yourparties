-- 0005_growth_events.sql — extend the events name allow-list for the viral-growth
-- surfaces (add-to-calendar + post-party recap + recap photo wall).
-- Same pattern as 0004: the base CHECK is auto-named events_name_check, so drop it
-- and re-add it RE-LISTING every existing name plus the new ones.

alter table public.events drop constraint events_name_check;
alter table public.events add constraint events_name_check
  check (name in (
    'party_created','link_shared','guest_viewed','guest_claimed',
    'guest_unclaimed','guest_rsvped','song_added','cta_clicked',
    'guest_to_host_converted',
    'spotify_export_started','spotify_export_completed','spotify_export_failed',
    -- viral-growth funnel additions
    'calendar_added','recap_viewed','recap_shared','recap_photo_added'));
