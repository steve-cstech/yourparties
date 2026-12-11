-- 0048: a reminder claim records the date it was about, so re-picking that date
-- doesn't send the reminder again.
--
-- 0045 clears a party's reminder claims whenever starts_at changes to a new, non-null
-- minute, so guests are reminded again before a moved date. That includes null → a
-- date, which is what a reopened "Find the date" vote does when the host picks again:
-- reopening sets starts_at to null, and the pick writes it back. If the host picks
-- the SAME date the guests were already reminded of, 0045 forgot the claim and the
-- next daily run mailed the same reminder a second time (code review, 4 Dec 2026).
--
-- So each claim now records the start it was sent for (email_sends.party_starts_at,
-- written by the daily batch from the party row it read), and the trigger function
-- clears a reminder claim only when the new start is a different minute from that
-- one. A move back to the reminded date keeps the claim; any other move clears it as
-- before. A claim with no recorded date (made before this migration, or by old code
-- still serving while the new build goes live) can't say which date it was for, so
-- it is cleared on every move, exactly as under 0045.
--
-- Recap claims are cleared exactly as before (when the new start is still ahead);
-- the batch records the date on them too, but nothing reads it there.
--
-- Additive: a nullable column old code never writes, and the same trigger function
-- with a narrower delete. The trigger itself (0045) is unchanged: its WHEN already
-- fires on null → date and on any change of minute, and this function decides which
-- claims go. Same lockdown as 0045.

alter table public.email_sends add column party_starts_at timestamptz;

comment on column public.email_sends.party_starts_at is
  'The party''s starts_at the email was about (reminders and recaps, from 0048). The date-change trigger (0045, 0048) keeps a reminder claim whose date is the new start''s minute, so re-picking the reminded date never resends it. Null = claimed before 0048: cleared on any move.';

create or replace function public.parties_date_change_resets_reminders()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  delete from public.email_sends
   where party_id = new.id
     and (
       (kind = 'reminder'
         and (party_starts_at is null
              or date_trunc('minute', party_starts_at) is distinct from date_trunc('minute', new.starts_at)))
       or (kind = 'recap' and new.starts_at > now())
     );
  return null;
end;
$$;

revoke all on function public.parties_date_change_resets_reminders() from public, anon, authenticated;
