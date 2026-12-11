-- 0003_cover.sql — real cover-photo upload for parties.
-- Adds a nullable cover_image_url column and a public Storage bucket the
-- service-role client uploads into. Nullable so existing rows and the
-- integration suite's token-only inserts stay valid.

alter table public.parties add column cover_image_url text;

-- Public bucket: service-role uploads bypass storage RLS; public read via
-- getPublicUrl. No anon policies added. The per-bucket file_size_limit /
-- allowed_mime_types are belt-and-braces on top of app-level validateCoverFile.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('party-covers', 'party-covers', true, 5242880,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
