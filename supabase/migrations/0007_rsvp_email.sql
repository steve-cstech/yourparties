-- 0007_rsvp_email.sql — optional reminder email captured at RSVP.
-- Nullable so existing rows and the integration suite's token-only inserts stay
-- valid. This is the first channel to reach a guest after they close the tab; the
-- address is never exposed to the client (guest view-models carry only a `mine`
-- boolean) and is only read server-side by the reminder job.

alter table public.rsvps add column reminder_email text;
