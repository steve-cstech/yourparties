-- 0009_reminder_log.sql — one row per email actually sent, so the daily reminder
-- cron is idempotent. Without this a retry or an overlapping run re-emails every
-- guest (see the warning at the top of scripts/send-reminders.mjs).
--
-- The unique constraint IS the guard: the sender inserts BEFORE it sends and treats
-- a duplicate-key error as "someone else already sent this", so two concurrent runs
-- can't both win the race. Cascades with the party like every other child table.

create table public.reminder_sends (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  party_id    uuid not null references public.parties(id) on delete cascade,
  rsvp_id     uuid not null references public.rsvps(id)   on delete cascade,
  kind        text not null check (kind in ('reminder', 'recap')),
  unique (rsvp_id, kind)
);
create index reminder_sends_party_id_idx on public.reminder_sends (party_id);

alter table public.reminder_sends enable row level security; -- no policies => default-deny

-- New table: the schema-wide grant in 0001 only covered tables that existed then.
grant select, insert, update, delete on public.reminder_sends to service_role;
