-- 0011_host_accounts.sql — optional host sign-in by emailed link.
--
-- Guests never sign in. A host may save a party to their email so they can get
-- back to it without the host link ("My parties"). Implemented in app code
-- (src/lib/host-auth.ts) rather than Supabase Auth so the browser still never
-- holds a Supabase client or token: the only client-side artefact is an httpOnly
-- session cookie.
--
-- Secrets are stored as SHA-256 hashes only. A database leak exposes no usable
-- sign-in link or session.

create table public.hosts (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  email          text not null unique check (email = lower(email) and length(email) <= 200),
  last_login_at  timestamptz
);

-- One row per emailed sign-in link. Single-use (used_at) and short-lived
-- (expires_at). party_id is set only when the request was made by a verified
-- host-link holder, and is attached to the account when the link is confirmed.
create table public.host_login_tokens (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  token_hash  text not null unique,
  email       text not null check (email = lower(email)),
  party_id    uuid references public.parties(id) on delete cascade,
  expires_at  timestamptz not null,
  used_at     timestamptz
);
create index host_login_tokens_expires_idx on public.host_login_tokens (expires_at);

create table public.host_sessions (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  token_hash  text not null unique,
  host_id     uuid not null references public.hosts(id) on delete cascade,
  expires_at  timestamptz not null
);
create index host_sessions_host_id_idx on public.host_sessions (host_id);

-- Ownership never cascades: deleting an account leaves its parties working via
-- their host links.
alter table public.parties
  add column owner_id uuid references public.hosts(id) on delete set null;
create index parties_owner_id_idx on public.parties (owner_id);

alter table public.hosts             enable row level security;
alter table public.host_login_tokens enable row level security;
alter table public.host_sessions     enable row level security;

grant select, insert, update, delete on public.hosts, public.host_login_tokens, public.host_sessions
  to service_role;
