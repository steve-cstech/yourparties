-- Each party has its own time zone: the one its wall-clock times (starts_at as typed,
-- the "Find the date" options) are read and shown in. A standard IANA name such as
-- 'Europe/Madrid'. NULL means Europe/London, which is what every party was before this
-- column, so no existing row changes and old code and app builds keep their behaviour.
--
-- Additive only (a nullable column): safe to deploy before the code that writes it.
-- Guest-safe, like the place: it rides along in PARTY_PUBLIC_COLUMNS.
alter table public.parties add column time_zone text;

alter table public.parties
  add constraint parties_time_zone_len
  check (time_zone is null or char_length(time_zone) between 1 and 64);
