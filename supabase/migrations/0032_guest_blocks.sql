-- 0032_guest_blocks.sql — moderation: a host can remove a guest, and a removed
-- guest can no longer write to that party.
--
-- A block is keyed by the guest's per-party token (the yp_g_<slug> cookie), so it
-- is scoped to one party by construction. Every guest write action checks it
-- through resolveGuestWrite (src/lib/guest-write.ts). Additive: old code ignores
-- the table.

create table public.party_guest_blocks (
  party_id    uuid        not null references public.parties(id) on delete cascade,
  guest_token text        not null,
  created_at  timestamptz not null default now(),
  primary key (party_id, guest_token)
);

-- Default-deny like every table: RLS on, no policies, DML for service_role only.
alter table public.party_guest_blocks enable row level security;
revoke all on public.party_guest_blocks from public, anon, authenticated;
grant select, insert, update, delete on public.party_guest_blocks to service_role;
