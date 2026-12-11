-- 0027: drop parties.theme (added in 0008).
--
-- Every party now has the one Espresso look, so nothing reads or writes the column:
-- PR #25 removed the theme picker, hostSetTheme and every read, and is live. This
-- is the second half of the two-PR rule for drops (stop using it, then remove it),
-- so the code serving during this deploy no longer knows the column exists.
--
-- Dropping the column drops its CHECK with it. Values hosts chose before the change
-- are discarded; they haven't been shown since #25.

alter table public.parties drop column theme;
