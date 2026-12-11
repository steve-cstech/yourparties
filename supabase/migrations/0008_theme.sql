-- 0008_theme.sql — host-selectable visual theme, applied to the party page AND the
-- OG invite card. Nullable (null => the default theme) so existing rows stay valid.
-- The allowed set is duplicated as a zod enum in validation.ts (THEME_KEYS); the
-- CHECK here is defense-in-depth so a bad value can never reach the row.

alter table public.parties add column theme text
  check (theme in ('default','sunset','neon','forest','berry','mono'));
