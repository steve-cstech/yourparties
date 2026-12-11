-- 0035: a confirmation belongs to the address it was sent to.
--
-- The app decides whether a save needs a fresh confirmation from a row it read
-- moments earlier. Two saves racing on that read can each write half of the state:
-- one sets address A with a fresh link mailed to A, the other (which saw no change)
-- writes address B alone. The row then holds B beside A's link, and whoever holds A
-- can confirm B without B's owner agreeing.
--
-- These triggers close that at the database: whenever an UPDATE changes the address
-- and leaves all three consent columns as they were, the confirmation is cleared
-- (unconfirmed, no live link, nothing sent). Every intended change writes a fresh
-- token or sets the columns itself, so only the race is affected. On an upsert the
-- ON CONFLICT branch is an UPDATE and is covered too; INSERTs start unconfirmed.

create or replace function public.rsvps_email_change_resets_consent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.reminder_email is distinct from old.reminder_email
     and new.reminder_email_token_hash is not distinct from old.reminder_email_token_hash
     and new.reminder_email_confirmed_at is not distinct from old.reminder_email_confirmed_at
     and new.reminder_email_confirm_sent_at is not distinct from old.reminder_email_confirm_sent_at then
    new.reminder_email_confirmed_at := null;
    new.reminder_email_token_hash := null;
    new.reminder_email_confirm_sent_at := null;
  end if;
  return new;
end;
$$;

revoke all on function public.rsvps_email_change_resets_consent() from public, anon, authenticated;

create trigger rsvps_email_change_resets_consent
  before update on public.rsvps
  for each row execute function public.rsvps_email_change_resets_consent();

create or replace function public.santa_members_email_change_resets_consent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.email is distinct from old.email
     and new.email_token_hash is not distinct from old.email_token_hash
     and new.email_confirmed_at is not distinct from old.email_confirmed_at
     and new.email_confirm_sent_at is not distinct from old.email_confirm_sent_at then
    new.email_confirmed_at := null;
    new.email_token_hash := null;
    new.email_confirm_sent_at := null;
  end if;
  return new;
end;
$$;

revoke all on function public.santa_members_email_change_resets_consent() from public, anon, authenticated;

create trigger santa_members_email_change_resets_consent
  before update on public.santa_members
  for each row execute function public.santa_members_email_change_resets_consent();
