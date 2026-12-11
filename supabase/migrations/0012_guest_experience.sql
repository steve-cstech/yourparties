-- 0012_guest_experience.sql — Phase 1B: guest list, announcements, chip-in total.
--
-- 1. UK occasion templates: widen the parties.template_key CHECK. The value only
--    selects a bring-list seed (src/lib/templates.ts) — it is not a theme.
-- 2. Chip-in total: cost_total_pence lets the guest page suggest an amount per
--    person. YourParties still never touches money — payment_url stays a
--    validated external link and this column is just a number to divide.
-- 3. Guest list: guest_list_visible lets a host hide who's coming. Social proof
--    is on by default, but not every party should publish its guest list.
-- 4. announcements: short host updates pinned on the guest page.
-- 5. reminder_sends -> email_sends: the same per-recipient send log, generalised
--    with announcement_id and a wider kind CHECK, so announcement emails are
--    idempotent per (guest, announcement) WITHOUT weakening the reminder/recap
--    guarantee (their rows have a null announcement_id and keep exactly the
--    uniqueness they had before).

-- 1. wider template CHECK -----------------------------------------------------
alter table public.parties drop constraint parties_template_key_check;
alter table public.parties add constraint parties_template_key_check check (template_key in (
  'bbq','birthday','bring_a_dish','house_party','dinner_party','games_night',
  'kids_party','leaving_do','hen_stag','christmas_do','bonfire_night',
  'secret_santa','custom'));

-- 2. chip-in total -----------------------------------------------------------
-- Bounded to £100,000 to match parsePoundsToPence' cap in src/lib/validation.ts.
alter table public.parties
  add column cost_total_pence int
  check (cost_total_pence is null or (cost_total_pence between 0 and 10000000));

-- 3. guest list visibility ---------------------------------------------------
alter table public.parties
  add column guest_list_visible boolean not null default true;

-- 4. announcements -----------------------------------------------------------
-- Length is capped in the DB as well as zod (400 chars), so a bug in one layer
-- can't store an essay. Cascades with the party like every other child table.
create table public.announcements (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  party_id   uuid not null references public.parties(id) on delete cascade,
  body       text not null check (length(body) between 1 and 400)
);
create index announcements_party_id_idx on public.announcements (party_id, created_at desc);

alter table public.announcements enable row level security; -- no policies => default-deny

-- New table: the schema-wide grant in 0001 only covered tables that existed then.
grant select, insert, update, delete on public.announcements to service_role;

-- 5. reminder_sends -> email_sends -------------------------------------------
alter table public.reminder_sends rename to email_sends;
alter index public.reminder_sends_party_id_idx rename to email_sends_party_id_idx;

alter table public.email_sends drop constraint reminder_sends_kind_check;
alter table public.email_sends add constraint email_sends_kind_check
  check (kind in ('reminder','recap','announcement','santa'));

-- Null for reminder/recap (which key on the RSVP); set for announcement sends.
alter table public.email_sends
  add column announcement_id uuid references public.announcements(id) on delete cascade;

-- Idempotency key, generalised. The unique constraint in 0009 was
-- (rsvp_id, kind) — the guard that makes the reminder cron safe to re-run. An
-- announcement needs one row per (guest, announcement), so the key gains the
-- announcement id, with the nil UUID standing in for "no announcement" so
-- reminder/recap rows keep their exact previous uniqueness.
alter table public.email_sends drop constraint reminder_sends_rsvp_id_kind_key;
create unique index email_sends_recipient_kind_ref_idx
  on public.email_sends (rsvp_id, kind, coalesce(announcement_id, '00000000-0000-0000-0000-000000000000'::uuid));

comment on table public.email_sends is
  'One row per email actually sent (or claimed before sending). The unique index on (rsvp_id, kind, coalesce(announcement_id, nil)) is the idempotency guard: insert first, and treat a duplicate-key error as "already sent".';
