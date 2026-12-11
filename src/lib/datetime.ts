// Deterministic date formatting, pinned to the en-GB locale and to the PARTY's time zone.
//
// Party times are formatted ONCE, server-side, and passed to client components as
// plain strings — they are never re-derived in the browser. Re-deriving them there
// was the cause of a hydration mismatch: `toLocaleString(undefined, …)` resolves the
// locale (and `new Date(...).getHours()` the timezone) from whatever runtime it runs
// in — en-GB / server-tz during SSR, en-US / device-tz during hydration — so the same
// node rendered two different strings. Pinning both axes makes the output identical
// everywhere: every viewer sees the party's own local time, wherever they open the link.
//
// Each party has its own zone (`parties.time_zone`). Every helper takes it as `tz`;
// null, undefined or '' mean Europe/London, so a party saved before zones existed
// (and an old app build, and the assistant channel without the field) behave exactly
// as they always did. The one place that reads the viewer's own clock is the
// browser-only "your time" note (YourTimeNote), which renders nothing on the server.

import { TIME_ZONES, zoneCity } from './time-zones'

const LOCALE = 'en-GB'
export const DEFAULT_TZ = 'Europe/London'

const zoneOf = (tz: string | null | undefined): string => (tz && tz.trim() ? tz : DEFAULT_TZ)

// One formatter per (shape, zone): building an Intl.DateTimeFormat is the slow part.
//
// The cache has a ceiling. A zone name is the same zone in any mix of capitals, and a
// name that is an alias is kept as it arrived (normalizeTimeZone), so the key space is
// whatever a caller cares to post: the create form reads its zone before any rate limit,
// and each formatter holds about 34 KB outside the JS heap. Without a ceiling a script
// could grow the server's memory until it was killed (security re-check, 2026-11-26).
// At the ceiling the entry used longest ago makes room (a Map keeps insertion order,
// and a hit moves its entry to the end), so the zones real pages keep using stay cached
// while a flood of fresh spellings only pushes out its own. There are about five shapes
// per zone, so the ceiling is roughly a hundred zones in use at once on one instance.
export const FORMATTER_CACHE_MAX = 500
const fmtCache = new Map<string, Intl.DateTimeFormat>()
function fmt(shape: string, tz: string | null | undefined, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const zone = zoneOf(tz)
  const key = `${shape}|${zone}`
  let f = fmtCache.get(key)
  if (f) {
    fmtCache.delete(key)
  } else {
    f = new Intl.DateTimeFormat(LOCALE, { ...opts, timeZone: zone })
    if (fmtCache.size >= FORMATTER_CACHE_MAX) {
      const oldest = fmtCache.keys().next()
      if (!oldest.done) fmtCache.delete(oldest.value)
    }
  }
  fmtCache.set(key, f)
  return f
}

/** How many formatters are cached now. For the test that pins the ceiling. */
export const formatterCacheSize = (): number => fmtCache.size

// Our own list's spelling of each zone on it, looked up without regard to capitals.
const LISTED_ZONES = new Map(TIME_ZONES.map((e) => [e.id.toLowerCase(), e.id]))

/**
 * A valid time-zone name in its canonical spelling, or null for anything else
 * (empty, too long, not a zone, a bare offset, an abbreviation). Never a reason to
 * refuse a party: callers fall back to London.
 */
export function normalizeTimeZone(s: string | null | undefined): string | null {
  if (typeof s !== 'string') return null
  const t = s.trim()
  if (!t || t.length > 64) return null
  // A bare offset ("+01:00") is a zone to the runtime but not a name: Node reads it as
  // an hour AHEAD of UTC and Postgres (`at time zone`, set_party_time_zone) as an hour
  // behind, so a stored one would move a party the wrong way on its next zone change.
  // Every real name starts with a letter (Etc/GMT+1 included).
  if (!/^[A-Za-z]/.test(t)) return null
  try {
    const resolved = new Intl.DateTimeFormat(LOCALE, { timeZone: t }).resolvedOptions().timeZone
    // A name with no "/" is an abbreviation or an old one-word link, and the two sides
    // disagree about those too: Node reads BST as Bangladesh (+6) and IST as India,
    // Postgres as British Summer Time (+1) and Israel. A device never reports one (it
    // reports Area/City, or UTC), so the only ones kept are the spellings of UTC.
    if (!t.includes('/')) return resolved === 'UTC' ? 'UTC' : null
    if (resolved.toLowerCase() === t.toLowerCase()) return resolved
    // The runtime handed back another name for the same zone: an older spelling
    // (Asia/Kolkata comes back as Asia/Calcutta, Europe/Kyiv as Europe/Kiev), which
    // would miss the curated list and its city names, and rename places. So a zone on
    // our list takes our spelling, and any other is kept exactly as given.
    return LISTED_ZONES.get(t.toLowerCase()) ?? t
  } catch {
    return null
  }
}

/** "UK time" for London (and empty); otherwise "New York time" — the curated city, else the id's last part. */
export function zoneLabel(tz: string | null | undefined): string {
  const zone = zoneOf(tz)
  if (zone === DEFAULT_TZ) return 'UK time'
  return `${zoneCity(zone)} time`
}

/** Human-readable party time, e.g. "Sat 4 Jul, 22:30". Null for missing/unparseable input. */
export function formatWhen(iso: string | null | undefined, tz?: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return fmt('when', tz, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d)
}

/**
 * Calendar-tile parts for the My parties list, e.g. { mon: 'OCT', day: '18' } —
 * the party's calendar day, like every other label here. Null for missing/unparseable.
 */
export function formatMonthDay(iso: string | null | undefined, tz?: string | null): { mon: string; day: string } | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const p: Record<string, string> = {}
  for (const part of fmt('md', tz, { month: 'short', day: 'numeric' }).formatToParts(d)) p[part.type] = part.value
  // en-GB abbreviates September as "Sept"; the tile wants a fixed three letters.
  return { mon: p.month.slice(0, 3).toUpperCase(), day: p.day }
}

// Day number of a calendar date in the zone (days since epoch of that date at 00:00 UTC):
// the difference of two is a whole number of calendar days, DST or not.
function dayNumber(d: Date, tz: string | null | undefined): number {
  const p: Record<string, string> = {}
  for (const part of fmt('ymd', tz, { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)) {
    p[part.type] = part.value
  }
  return Math.round(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) / 86_400_000)
}

/**
 * "today" / "tomorrow" / "in 9 days" / "yesterday" / "3 days ago", comparing calendar
 * days in the party's zone. Null for missing/unparseable input.
 */
export function formatRelativeDay(
  iso: string | null | undefined,
  now: Date = new Date(),
  tz?: string | null,
): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const diff = dayNumber(d, tz) - dayNumber(now, tz)
  if (diff === 0) return 'today'
  if (diff === 1) return 'tomorrow'
  if (diff === -1) return 'yesterday'
  return diff > 0 ? `in ${diff} days` : `${-diff} days ago`
}

/**
 * Value for an `<input type="datetime-local">`: "YYYY-MM-DDTHH:mm" in the party's zone.
 * '' for missing/unparseable input. Uses the same timezone as display so the host
 * edits the value they see (and the create action, which parses the naive input,
 * round-trips consistently).
 */
export function toDatetimeLocalValue(iso: string | null | undefined, tz?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p: Record<string, string> = {}
  for (const part of fmt('parts', tz, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d)) {
    p[part.type] = part.value
  }
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}

/**
 * Offset of a zone at a given UTC instant, in ms, such that
 * zoneWallClock = utcInstant + offset (e.g. +3600000 for London in summer).
 */
export function zoneOffsetMs(utcMs: number, tz?: string | null): number {
  const p: Record<string, string> = {}
  for (const part of fmt('offset', tz, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(utcMs))) {
    p[part.type] = part.value
  }
  const wallAsUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
  return wallAsUtc - utcMs
}

// How long after a party's start time the page flips to recap mode. A grace window
// (rather than flipping at the start instant) means a party that starts at 22:30
// doesn't show a "recap" at 22:31 while it's still going. Sized generously (a long
// evening/all-day event shouldn't flip mid-party) at the cost of the recap appearing
// a little later. starts_at is a UTC instant, so this is an unambiguous instant
// comparison — no timezone hazard. (A host "end my party" override / explicit
// ends_at would be the next step if hosts want the recap sooner or later.)
export const RECAP_GRACE_HOURS = 12

/**
 * True once a party is over (now is past start + {@link RECAP_GRACE_HOURS}). A party
 * with no/unparseable start never counts as over (we can't know when it ended), so
 * the normal guest board keeps rendering. `now` is injectable for tests.
 */
export function isPartyOver(startsAt: string | null | undefined, now: Date = new Date()): boolean {
  const over = partyOverAt(startsAt)
  return over !== null && now.getTime() > over.getTime()
}

/** The moment {@link isPartyOver} turns true, or null for a no/unparseable start. */
export function partyOverAt(startsAt: string | null | undefined): Date | null {
  if (!startsAt) return null
  const start = new Date(startsAt)
  if (Number.isNaN(start.getTime())) return null
  return new Date(start.getTime() + RECAP_GRACE_HOURS * 60 * 60 * 1000)
}

const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/
const HAS_OFFSET = /[zZ]$|[+-]\d{2}:\d{2}$/

/**
 * Convert a party start time to a UTC ISO string for storage (null if unparseable).
 *
 * The host types a *naive* wall-clock time in a datetime-local input (e.g.
 * "2026-07-04T22:30" — no timezone). We interpret it as local time in `tz` (the
 * party's zone; London when empty) so it round-trips exactly with the pinned display
 * ({@link formatWhen}): type 22:30, see 22:30, regardless of where the server runs. `Date.parse`/`new Date()` on a
 * naive string uses the *server's* timezone, which silently shifts the stored
 * instant on a non-UK server — the bug this fixes.
 *
 * A string that already carries an explicit offset (Z or ±HH:MM) is an absolute
 * instant and is honored as-is, never re-shifted (e.g. a value from the assistant API).
 */
export function partyStartToUtc(input: string | null | undefined, tz?: string | null): string | null {
  if (!input) return null
  const s = input.trim()
  if (!s) return null

  if (HAS_OFFSET.test(s)) {
    const t = Date.parse(s)
    return Number.isNaN(t) ? null : new Date(t).toISOString()
  }

  const m = s.match(WALL_CLOCK)
  if (!m) return null
  const [, y, mo, d, h, mi, se] = m
  const wallAsUtc = Date.UTC(+y, +mo - 1, +d, +h, +mi, se ? +se : 0)
  // Date.UTC rolls out-of-range parts over (month 13 → next year) instead of failing,
  // so reject anything that didn't survive the round-trip (e.g. "2026-13-40T99:99").
  const back = new Date(wallAsUtc)
  if (
    back.getUTCFullYear() !== +y ||
    back.getUTCMonth() !== +mo - 1 ||
    back.getUTCDate() !== +d ||
    back.getUTCHours() !== +h ||
    back.getUTCMinutes() !== +mi ||
    back.getUTCSeconds() !== (se ? +se : 0)
  ) {
    return null
  }
  // First-guess the offset from the naive instant, then refine once so times near a
  // DST boundary resolve to the correct side.
  let off = zoneOffsetMs(wallAsUtc, tz)
  let utcMs = wallAsUtc - off
  const off2 = zoneOffsetMs(utcMs, tz)
  if (off2 !== off) utcMs = wallAsUtc - off2
  return new Date(utcMs).toISOString()
}
