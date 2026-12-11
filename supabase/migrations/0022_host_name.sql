-- 0022_host_name.sql — the host's display name, as a real column.
--
-- Until now the guest page guessed the host from the first word of the title
-- ("Sam's 30th" → "Sam"), which reads badly for titles like "Summer BBQ". Hosts
-- can now type their name in Party details; it is shown to guests by design
-- (the updates strip, the day-one intro, the composer avatar).
--
-- Nullable, no backfill: null keeps the title-derived guess, so every existing
-- party reads exactly as before and the old code serves fine against the new
-- schema. Length mirrors hostEditInput.host_name (optionalText(60)).

alter table public.parties
  add column host_name text
  check (host_name is null or char_length(host_name) <= 60);
