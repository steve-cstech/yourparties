-- 0016_guest_email_consent.sql — guest addresses must be CONFIRMED before we mail them.
--
-- Until now any visitor could type any address into the RSVP (or Secret Santa)
-- form and we would mail it reminders, recaps, announcements and draw emails, with
-- host-written text, from our domain. That's an open relay for anyone who scripts
-- the form. From here on:
--
-- 1. rsvps / santa_members carry a per-party CONFIRMATION: an address only receives
--    the single confirmation email until its owner clicks through it. The token is
--    stored HASHED (like host login tokens); confirm_sent_at drives both the 24h
--    re-send throttle and the 7-day token expiry. Existing addresses are left
--    UNCONFIRMED on purpose: grandfathering them would keep the relay open.
-- 2. email_suppressions is the global unsubscribe list, checked before every guest
--    email (src/lib/guest-mail.ts). Keyed by the lower-cased address.
--
-- email_sends.kind is unchanged: confirmation emails are throttled per address
-- change by confirm_sent_at, not logged per (recipient, kind).

-- rsvps.reminder_email gets the same lower-case + length CHECK as santa_members.email.
-- zod already caps addresses at 200 chars, so nothing should be longer; if anything
-- is, stop HERE with a clear message (the migration runs in one transaction, so
-- nothing below has been applied) rather than dying on the CHECK.
do $$
declare n int;
begin
  select count(*) into n from public.rsvps where length(trim(reminder_email)) > 200;
  if n > 0 then
    raise exception '0016: % rsvps.reminder_email value(s) are over 200 characters; fix them before applying', n;
  end if;
end $$;

update public.rsvps
   set reminder_email = nullif(lower(trim(reminder_email)), '')
 where reminder_email is not null
   and reminder_email is distinct from nullif(lower(trim(reminder_email)), '');

alter table public.rsvps
  add column reminder_email_confirmed_at    timestamptz,
  add column reminder_email_token_hash      text unique,
  add column reminder_email_confirm_sent_at timestamptz,
  add constraint rsvps_reminder_email_check
    check (reminder_email is null or (reminder_email = lower(reminder_email) and length(reminder_email) <= 200));

alter table public.santa_members
  add column email_confirmed_at    timestamptz,
  add column email_token_hash      text unique,
  add column email_confirm_sent_at timestamptz;

create table public.email_suppressions (
  email      text primary key check (email = lower(email) and length(email) <= 200),
  created_at timestamptz not null default now(),
  reason     text not null default 'unsubscribe' check (reason in ('unsubscribe'))
);

-- Same posture as every other table: RLS on with no policies (default deny), DML
-- only for the server role, and explicit revokes from the client-facing roles (0010's
-- default privileges should already cover this; being explicit costs nothing).
alter table public.email_suppressions enable row level security;
revoke all on public.email_suppressions from anon, authenticated;
grant select, insert, update, delete on public.email_suppressions to service_role;
