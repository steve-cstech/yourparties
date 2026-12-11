// Minimal RFC 5545 iCalendar builder for the "add to calendar" hook. Pure + no
// I/O so it's unit-testable. Only guest-safe fields go in — never the host token.
//
// Party times are stored as UTC instants (see datetime.ts), so DTSTART/DTEND are
// emitted as UTC (`...Z`) and the calendar app renders them in the viewer's own
// timezone — correct for an absolute event instant.

export interface IcsInput {
  uid: string
  title: string
  startsAt: string | null | undefined // UTC ISO
  location?: string | null
  url?: string | null
  description?: string | null
  durationMinutes?: number // default 3h
  now?: Date // injectable for tests (DTSTAMP)
}

// UTC instant -> "YYYYMMDDTHHMMSSZ".
function icsUtc(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}` +
    `T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
  )
}

// Escape TEXT values per RFC 5545 §3.3.11 (backslash, semicolon, comma, newlines —
// every form, a bare CR included, or it would split the line and corrupt the file).
function esc(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n')
}

// Build a full VCALENDAR string, or null if there's no usable start instant
// (a dateless party can't produce a calendar event).
export function buildIcs(input: IcsInput): string | null {
  if (!input.startsAt) return null
  const start = new Date(input.startsAt)
  if (Number.isNaN(start.getTime())) return null

  const durMs = (input.durationMinutes ?? 180) * 60 * 1000
  const end = new Date(start.getTime() + durMs)
  const stamp = input.now ?? new Date()

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//YourParties//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${esc(input.uid)}`,
    `DTSTAMP:${icsUtc(stamp)}`,
    `DTSTART:${icsUtc(start)}`,
    `DTEND:${icsUtc(end)}`,
    `SUMMARY:${esc(input.title)}`,
  ]
  if (input.location) lines.push(`LOCATION:${esc(input.location)}`)
  if (input.description) lines.push(`DESCRIPTION:${esc(input.description)}`)
  if (input.url) lines.push(`URL:${esc(input.url)}`)
  lines.push('END:VEVENT', 'END:VCALENDAR')

  // CRLF line endings are what the spec requires and what calendar apps expect.
  return lines.join('\r\n') + '\r\n'
}
