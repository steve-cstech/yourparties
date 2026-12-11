-- 0004_spotify.sql — export the party playlist to Spotify.
-- Additive, nullable columns (same pattern 0003 used for cover_image_url) so
-- existing rows and the integration suite's token-only inserts stay valid. No
-- OAuth tokens are persisted — only the resulting playlist id/url + sync time.

alter table public.parties add column spotify_playlist_id  text;
alter table public.parties add column spotify_playlist_url text;
alter table public.parties add column spotify_synced_at    timestamptz;

-- Extend the events name allow-list with the three Spotify funnel events. The
-- base CHECK in 0001_init.sql is inline + unnamed, so Postgres auto-names it
-- events_name_check — the drop below targets that.
alter table public.events drop constraint events_name_check;
alter table public.events add constraint events_name_check
  check (name in (
    'party_created','link_shared','guest_viewed','guest_claimed',
    'guest_unclaimed','guest_rsvped','song_added','cta_clicked',
    'guest_to_host_converted',
    'spotify_export_started','spotify_export_completed','spotify_export_failed'));
