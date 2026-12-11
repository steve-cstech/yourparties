-- 0045: a party whose date moves gets its day-before reminder again.
--
-- The daily reminder and recap claim a row in email_sends before sending, and the
-- unique indexes there (0023, 0030, 0037) keep one reminder/recap per guest per party
-- for good. When the host moves the date, the reminder already sent named the OLD
-- date, so guests would never be told the day before the new one (decided 3 Dec 2026:
-- they should be).
--
-- This trigger clears those claims whenever starts_at changes to a new, non-null
-- moment: the party's reminder rows always, and its recap rows too when the new
-- start is still ahead (a party that hasn't happened yet has nothing to recap). One
-- place covers every writer of the date: editDetails, pickDate (also after a
-- reopened vote: reopening sets no date, so the reset waits for the new pick),
-- set_party_time_zone (0043), the app's routes and the example's daily reset.
--
-- Compared to the minute: the forms send minutes only, so a start stored with
-- seconds (the assistant channel takes any ISO time) is rewritten on every save
-- of the details; that isn't a move and mustn't resend the reminder.
--
-- Clearing the claim doesn't send anything by itself: a guest is reminded again only
-- when a later daily run finds the new date in its window (15 to 40 hours ahead).
--
-- Additive: a trigger the old code never sees. Same lockdown as 0035.

create or replace function public.parties_date_change_resets_reminders()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  delete from public.email_sends
   where party_id = new.id
     and (kind = 'reminder' or (kind = 'recap' and new.starts_at > now()));
  return null;
end;
$$;

revoke all on function public.parties_date_change_resets_reminders() from public, anon, authenticated;

create trigger parties_date_change_resets_reminders
  after update of starts_at on public.parties
  for each row
  when (new.starts_at is not null
        and date_trunc('minute', new.starts_at) is distinct from date_trunc('minute', old.starts_at))
  execute function public.parties_date_change_resets_reminders();
