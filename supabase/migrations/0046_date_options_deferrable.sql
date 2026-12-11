-- 0046: changing a party's time zone no longer fails on close offered dates.
--
-- set_party_time_zone (0043) moves every offered date in one UPDATE, but a plain
-- unique constraint is checked row by row as the rows change. Dates offered at 1pm
-- and 2pm, moved from Madrid to London, become 12pm and 1pm: the first row lands on
-- the second row's old moment before that row has moved, and the whole update fails
-- with a duplicate key on date_options_party_id_starts_at_key.
--
-- A DEFERRABLE INITIALLY IMMEDIATE unique constraint is checked at the end of the
-- statement instead, so a shift that leaves every date distinct succeeds, and a real
-- duplicate is still refused (addDateOption's own check runs first anyway).
--
-- Nothing references this constraint: the composite foreign key from date_votes
-- (0041) points at unique (id, party_id), and no code upserts on (party_id,
-- starts_at). Additive for the old code: the same rule, checked a moment later.

alter table public.date_options
  drop constraint date_options_party_id_starts_at_key;

alter table public.date_options
  add constraint date_options_party_id_starts_at_key
  unique (party_id, starts_at) deferrable initially immediate;
