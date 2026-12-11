-- 0029_app_auth.sql — sign-in for the native host app.
--
-- The app holds no cookies: it signs in to the same `hosts` account (email link,
-- Google, Apple) and gets a host_sessions token it sends as a Bearer header. Every
-- way back into the app from a browser or an email carries a short-lived code
-- that is bound to the device that asked for it (PKCE-style): the app keeps a
-- random verifier and sends only challenge = base64url(sha256(verifier)). A code
-- minted for that challenge is redeemed only together with the verifier, so an
-- intercepted code or a forwarded email is useless.
--
-- Additive only: a new table and a nullable column with no backfill, so the old
-- code keeps working against this schema while the new build deploys.

-- -------------------------------------------------------------------------
-- app_handoffs: single-use codes that hand a result back to the app.
--   kind 'session'     — a finished Google/Apple web sign-in, redeemed at
--                         /api/app/v1/auth/exchange with the verifier;
--   kind 'apple_nonce' — the nonce for native Sign in with Apple, consumed by
--                         /api/app/v1/auth/apple (no challenge, no host yet).
-- Consumed atomically (update … where used_at is null and expires_at > now() and
-- kind = $kind), as consumeLoginToken does. host_id cascades so a live handoff
-- never blocks deleting an account.
-- -------------------------------------------------------------------------
create table public.app_handoffs (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  code_hash   text not null unique,
  kind        text not null check (kind in ('session', 'apple_nonce')),
  challenge   text check (challenge is null or challenge ~ '^[A-Za-z0-9_-]{43}$'),
  host_id     uuid references public.hosts(id) on delete cascade,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  -- A session handoff always names the account and the device; a nonce has neither.
  constraint app_handoffs_kind_shape check (
    (kind = 'session' and challenge is not null and host_id is not null)
    or (kind = 'apple_nonce' and challenge is null and host_id is null)
  )
);
create index app_handoffs_expires_idx on public.app_handoffs (expires_at);
create index app_handoffs_host_id_idx on public.app_handoffs (host_id);

-- -------------------------------------------------------------------------
-- An emailed sign-in link requested from the app is bound to that device's
-- challenge. The binding is checked both ways: the web confirm (confirmSignIn)
-- refuses a token that has one, and the app's confirm refuses one that doesn't.
-- -------------------------------------------------------------------------
alter table public.host_login_tokens
  add column app_challenge text
    check (app_challenge is null or app_challenge ~ '^[A-Za-z0-9_-]{43}$');

-- Same posture as 0011/0015: RLS on with no policies (default deny) and DML only
-- for the server role. 0010's default privileges keep anon/authenticated at zero
-- for new tables; the RLS sweep in test/integration/db.test.ts asserts it.
alter table public.app_handoffs enable row level security;

grant select, insert, update, delete on public.app_handoffs to service_role;
