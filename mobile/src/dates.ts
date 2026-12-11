import { MAX_DATE_OPTIONS, MIN_DATE_OPTIONS } from '../../src/lib/limits'

// The server reads "YYYY-MM-DDTHH:mm" in the party's time zone (the phone's own at
// creation, the host's pick in Settings; UK time when a party has none), as it does for
// the web form's datetime-local input, so the app sends the wall-clock the host picked
// and shows the host dates only through ukWhen below.
const pad = (n: number) => String(n).padStart(2, '0')

/** The phone's own IANA zone ("Europe/Madrid"), or null where the runtime can't say. Hermes has Intl. */
export function deviceTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null
  } catch {
    return null
  }
}

export function wallClock(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * A date as the app shows it, in UK style whatever the phone's language: "Fri 27 Nov 2026, 19:00"
 * (day first, 24-hour clock, like the server's labels). Built by hand rather than with Intl, so a
 * phone set to US English (or a Hermes build without full locale data) can't turn it into 11/27.
 */
export function ukWhen(d: Date): string {
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// A party time before 07:00 is usually a slip (a 12-hour clock's "5" for 5pm), so the
// app asks "Is that right?" when the host has just picked one (confirmEarlyTime, ui.tsx).
export const EARLY_BEFORE_HOUR = 7

export function isEarly(d: Date): boolean {
  return d.getHours() < EARLY_BEFORE_HOUR
}

/** The first early date in a list (empty rows skipped), or null. */
export function earlyTime(dates: (Date | null)[]): Date | null {
  return dates.find((d): d is Date => d !== null && isEarly(d)) ?? null
}

/** "05:00", as ukWhen shows a time. */
export function clockTime(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function parseWallClock(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(s)
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1).map(Number)
  const date = new Date(y, mo - 1, d, h, mi)
  // Rejects overflow such as 2026-02-31.
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null
  if (date.getHours() !== h || date.getMinutes() !== mi) return null
  return date
}

// "Find the date": the dates to vote on, checked with the server's count and repeat
// rules (parseDateOptions in src/lib/date-vote.ts, which the app can't bundle) so a
// bad list gets its message before posting, word for word, and in the server's
// order. mobile/__tests__/date-options-parity.test.ts runs both on the same lists. Whether
// a date is still ahead is left to the server: it reads the wall-clock in the party's
// zone, and the phone's clock can be hours either side of that, so a check here would
// refuse dates the server accepts. Empty rows are skipped. Returns the comma-joined
// field, or the message.
export function dateOptionsField(dates: (Date | null)[]): { ok: true; value: string } | { ok: false; error: string } {
  const picked = dates.filter((d): d is Date => d !== null)
  if (picked.length < MIN_DATE_OPTIONS) return { ok: false, error: 'Offer at least two dates to vote on.' }
  if (picked.length > MAX_DATE_OPTIONS) return { ok: false, error: 'Offer at most six dates to vote on.' }
  const wall = picked.map(wallClock)
  if (new Set(wall).size !== wall.length) return { ok: false, error: 'Offer each date only once.' }
  return { ok: true, value: wall.join(',') }
}
