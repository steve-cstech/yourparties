-- 0010_revoke_public_roles.sql — make "only service_role touches public" explicit.
--
-- 0001 assumed Supabase does not grant DML on new tables to anon/authenticated.
-- Current Supabase images DO (via default privileges owned by postgres and
-- supabase_admin), so the publishable key had full table grants and EXECUTE on
-- claim_item / unclaim_item (0002 revoked only from PUBLIC, not from anon). RLS
-- default-deny still blocked table rows, but the RPCs are SECURITY DEFINER and
-- bypass RLS. This removes every grant from the two client-facing roles, so a
-- leaked publishable key can do nothing regardless of platform defaults.

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;

-- Future objects created by the migration role (postgres) get no client grants.
-- supabase_admin's defaults can't be altered from here; objects it creates are
-- not ours, and every app table is created by these migrations.
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
