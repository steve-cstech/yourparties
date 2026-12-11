-- 0015_social_signin.sql — optional host sign-in with Google / Apple.
--
-- Guests never sign in; this only adds another way for a HOST to reach the
-- existing optional account (src/lib/host-auth.ts). A provider identity is a
-- row attached to the same `hosts` account the emailed link flow uses, so the
-- linking policy is: known identity first, then provider-verified email match
-- (the account the magic link would have used), then a brand-new account.
--
-- Implemented in app code (src/lib/social-auth.ts) rather than Supabase Auth,
-- for the same reason as 0011: the browser still never holds a Supabase client
-- or token — the only client-side artefacts are httpOnly cookies, and the whole
-- OAuth round-trip is driven by route handlers + plain anchor tags.

create table public.host_identities (
  id                  uuid primary key default gen_random_uuid(),
  created_at          timestamptz not null default now(),
  host_id             uuid not null references public.hosts(id) on delete cascade,
  provider            text not null check (provider in ('google','apple')),
  provider_account_id text not null,  -- the provider's stable `sub` claim
  email               text not null check (email = lower(email) and length(email) <= 200),
  name                text,            -- Apple sends a name only on FIRST sign-in
  unique (provider, provider_account_id)
);
create index host_identities_host_id_idx on public.host_identities (host_id);

-- Same posture as 0011: RLS on with no policies (default deny) and DML only for
-- the server role. 0010's default privileges keep anon/authenticated at zero
-- for new tables; the RLS sweep in test/integration/db.test.ts asserts it.
alter table public.host_identities enable row level security;

grant select, insert, update, delete on public.host_identities to service_role;

-- Funnel: host-side telemetry only — which sign-in method hosts actually use.
-- Host-side events can never pollute the guest denominators (recordView already
-- excludes hosts), and logEvent still swallows failures. Same pattern as
-- 0004/0005/0013 — re-list every existing name plus the two new ones.
alter table public.events drop constraint events_name_check;
alter table public.events add constraint events_name_check
  check (name in (
    'party_created','link_shared','guest_viewed','guest_claimed',
    'guest_unclaimed','guest_rsvped','song_added','cta_clicked',
    'guest_to_host_converted',
    'spotify_export_started','spotify_export_completed','spotify_export_failed',
    'calendar_added','recap_viewed','recap_shared','recap_photo_added',
    'santa_joined','santa_drawn',
    -- Host account sign-in method (0015)
    'host_signed_in','host_signin_failed'));
