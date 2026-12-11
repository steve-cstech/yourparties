-- 0028_apple_revoke_token.sql — account deletion (App Review 5.1.1(v)): keep what's
-- needed to revoke Sign in with Apple (Apple TN3194), and delete the account row
-- only once it owns no party.
--
-- Apple's token exchange returns a refresh token alongside the id_token. Revoking
-- it at https://appleid.apple.com/auth/revoke needs that token AND the client_id it
-- was issued to (the web Services ID today; the iOS bundle ID once the native
-- app exchanges its own codes), with a client secret signed for that same id.
--
-- Selected only by deleteAccount (src/lib/host-account.ts). Written on every Apple
-- sign-in, because each code exchange issues a new refresh token. Identities from
-- before this migration have neither column; deleting such an account falls back
-- to TN3194's manual path (the user removes the app under Apple ID settings).
--
-- Additive: nullable columns with no backfill, and a new function, so the old
-- code keeps working against this schema while the new build deploys.

alter table public.host_identities
  add column revoke_token     text,
  add column revoke_client_id text,
  add constraint host_identities_revoke_pair
    check ((revoke_token is null) = (revoke_client_id is null));

-- -------------------------------------------------------------------------
-- delete_host_if_unowned: the last step of deleteAccount. Deletes the hosts row
-- only if no party still names it as owner, under a lock that closes the gap
-- between the app's "none left" listing and the delete.
--
-- FOR UPDATE on the hosts row conflicts with the FOR KEY SHARE that every insert
-- or owner_id update referencing it takes. So a createParty or attachPartyToHost
-- that is mid-flight finishes first and its party is seen by the check below
-- (READ COMMITTED: a fresh snapshot per statement), and one that starts after the
-- lock waits, then fails its foreign key once the row is gone. Without this, a
-- party created after the last listing would outlive the account with owner_id
-- set null (ON DELETE SET NULL, 0011) and keep working through its host link.
--
-- Returns 'deleted' | 'still_owned' (the app purges again and retries) |
-- 'not_found' (already deleted, e.g. a double submit).
-- -------------------------------------------------------------------------
create or replace function public.delete_host_if_unowned(p_host_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.hosts where id = p_host_id for update;
  if not found then
    return 'not_found';
  end if;
  if exists (select 1 from public.parties where owner_id = p_host_id) then
    return 'still_owned';
  end if;
  delete from public.hosts where id = p_host_id;
  return 'deleted';
end;
$$;

revoke all on function public.delete_host_if_unowned(uuid) from public, anon, authenticated;
grant execute on function public.delete_host_if_unowned(uuid) to service_role;
