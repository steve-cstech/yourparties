-- 0030: one reminder / recap per address per party, across cron runs.
--
-- The batches already drop same-address duplicates within one run (dedupeByEmail,
-- earliest RSVP wins). The gap is ACROSS runs: consecutive windows overlap by the
-- hour of cron slack, so a party near the overlap is seen by two runs. If, between
-- them, the RSVP that was mailed changes its address or (for reminders) changes to
-- "no", the second run mails another RSVP at the same address. Narrow, but real.
-- The claim now also records the normalised recipient address, and a partial
-- unique index on (kind, party_id, recipient_email) makes the second claim a 23505,
-- which every sender already treats as "already sent". (An RSVP the host deletes
-- takes its claim with it — rsvp_id cascades, 0009 — so that case stays uncovered:
-- keeping the claim would need the FK changed and the recipient index rebuilt.)
--
-- party_id has been not null since the table was born (0009), so the key is sound.
-- Only reminders and recaps carry it: announcements and Santa draws are keyed per
-- recipient row already, and host_again is keyed per party.
--
-- Additive: nullable, no backfill (every existing row is null, so the index is
-- empty at creation), and the live code doesn't write the column, so it serves
-- unchanged against this schema while the new build deploys.

alter table public.email_sends
  add column recipient_email text;

create unique index email_sends_recipient_email_idx on public.email_sends (kind, party_id, recipient_email)
  where kind in ('reminder', 'recap') and recipient_email is not null;

comment on column public.email_sends.recipient_email is
  'The normalised address a reminder or recap was claimed for. Null for other kinds and for claims from before 0030.';

comment on table public.email_sends is
  'One row per email actually sent (or claimed before sending). Three partial unique indexes are the idempotency guard: (kind, rsvp_id, announcement_id, santa_member_id) for guest mail, (kind, party_id, recipient_email) for reminders and recaps so one address is mailed once per party even across runs, and (party_id) for host_again. Insert first, and treat a duplicate-key error as "already sent".';
