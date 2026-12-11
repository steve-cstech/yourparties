-- 0017_photo_reports.sql — report a single photo, not just the whole party.
--
-- A report may now point at one photo on the party's recap wall, and the admin can
-- remove that photo from the queue without taking the party down.
--
-- Deliberately NO foreign key (same reasoning as `events`): a photo report must
-- outlive the photo it is about, AND keep saying which photo that was. With
-- ON DELETE SET NULL, a photo removed by its uploader, the host or the admin would
-- blank the column and the report would silently turn into a party report; the
-- queue could no longer show "photo already removed". Integrity is enforced at
-- WRITE time instead: createReport (src/lib/reports.ts) only stores a photo id it
-- has just verified belongs to the slug-derived party.
--
-- A party takedown cascades its photos; those reports are closed by the snapshotted
-- party_slug like every other report on the party.
--
-- No new grants: reports is already granted to service_role only (0014), and RLS
-- with no policies keeps it default-deny for everyone else.

alter table public.reports add column photo_id uuid;

create index reports_photo_id_idx on public.reports (photo_id);
