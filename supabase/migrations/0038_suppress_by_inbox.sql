-- Unsubscribing covers every spelling of the inbox (security check 2026-11-21, E2).
--
-- From now on suppressEmail stores the address as typed AND its inbox key
-- (inboxKey in src/lib/guest-mail.ts: `name+tag@` is `name@`; for Gmail the dots
-- don't count and googlemail.com is gmail.com), and sendGuestEmail checks both. This
-- backfills the inbox key for every address already on the list, so someone who
-- unsubscribed as name+1@gmail.com isn't mailed as name+2@gmail.com.
--
-- Additive: it only inserts rows. The expression must stay in step with inboxKey.

insert into public.email_suppressions (email, reason, created_at)
select k.key, 'unsubscribe', s.created_at
from public.email_suppressions s
cross join lateral (
  select
    case
      when split_part(s.email, '@', 2) in ('gmail.com', 'googlemail.com') then
        coalesce(nullif(replace(regexp_replace(split_part(s.email, '@', 1), '^([^+]+)\+.*$', '\1'), '.', ''), ''),
                 regexp_replace(split_part(s.email, '@', 1), '^([^+]+)\+.*$', '\1'))
        || '@gmail.com'
      else
        regexp_replace(split_part(s.email, '@', 1), '^([^+]+)\+.*$', '\1') || '@' || split_part(s.email, '@', 2)
    end as key
) k
where s.email like '%@%'
  and k.key <> s.email
on conflict (email) do nothing;
