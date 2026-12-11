-- 0033_host_devices.sql — push notifications for the native app (Milestone 4b).
--
-- host_devices: one row per phone that turned notifications on. Each row is tied
-- to the SESSION that registered it (on delete cascade), not only to the account,
-- so signing out on that phone, an Apple consent revocation (which deletes the
-- account's sessions) or deleting the account stops its pushes with no extra step.
-- notifyHost (src/lib/push.ts) also sends only to devices whose session is live.
-- expo_push_token is unique: a shared phone moves to whoever registered it last.
--
-- push_tickets: Expo's ticket ids, kept until their receipt is checked (or a day
-- has passed, when Expo forgets them), so a DeviceNotRegistered receipt can delete
-- a dead device. Additive: old code ignores both tables.

create table public.host_devices (
  id              uuid        primary key default gen_random_uuid(),
  host_id         uuid        not null references public.hosts(id) on delete cascade,
  session_id      uuid        not null references public.host_sessions(id) on delete cascade,
  expo_push_token text        not null unique,
  platform        text        not null check (platform in ('ios', 'android')),
  enabled         boolean     not null default true,
  last_seen_at    timestamptz not null default now(),
  created_at      timestamptz not null default now()
);
create index host_devices_host_id_idx on public.host_devices (host_id);
create index host_devices_session_id_idx on public.host_devices (session_id);

create table public.push_tickets (
  ticket_id  text        primary key,
  device_id  uuid        not null references public.host_devices(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index push_tickets_created_at_idx on public.push_tickets (created_at);
create index push_tickets_device_id_idx on public.push_tickets (device_id);

-- Default-deny like every table: RLS on, no policies, DML for service_role only.
alter table public.host_devices enable row level security;
alter table public.push_tickets enable row level security;
revoke all on public.host_devices, public.push_tickets from public, anon, authenticated;
grant select, insert, update, delete on public.host_devices, public.push_tickets to service_role;
