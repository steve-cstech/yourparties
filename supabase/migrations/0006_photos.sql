-- 0006_photos.sql — guest photo wall on the post-party recap.
-- Same shape as the other child tables: party_id is denormalised so every query
-- can be scoped by it (the IDOR guard), guest_token owns the row (guest can delete
-- own; host can delete any). RLS default-deny; DML granted only to service_role.

create table public.photos (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  party_id      uuid not null references public.parties(id) on delete cascade,
  guest_token   text,            -- owner can delete own; host can delete any
  added_by_name text,
  image_url     text not null    -- absolute Supabase Storage public URL
);
create index photos_party_id_idx on public.photos (party_id);

alter table public.photos enable row level security; -- no policies => default-deny

-- New table: the schema-wide grant in 0001 only covered tables that existed then,
-- so grant DML on this one explicitly to service_role.
grant select, insert, update, delete on public.photos to service_role;

-- Public bucket, same model as party-covers (0003): service-role uploads bypass
-- storage RLS, public read via getPublicUrl. Belt-and-braces size/mime limits on
-- top of the app-level upload validation (addPhoto reuses validateCoverFile).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('party-photos', 'party-photos', true, 5242880,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
