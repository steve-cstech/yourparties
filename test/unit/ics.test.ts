import { describe, it, expect } from 'vitest'
import { buildIcs } from '@/lib/ics'

const NOW = new Date('2026-01-01T00:00:00.000Z')

describe('buildIcs', () => {
  it('returns null when there is no start instant', () => {
    expect(buildIcs({ uid: 'x', title: 'Party', startsAt: null, now: NOW })).toBeNull()
    expect(buildIcs({ uid: 'x', title: 'Party', startsAt: undefined, now: NOW })).toBeNull()
    expect(buildIcs({ uid: 'x', title: 'Party', startsAt: 'not a date', now: NOW })).toBeNull()
  })

  it('emits DTSTART/DTEND in UTC with a default 3h duration', () => {
    const ics = buildIcs({
      uid: 'party-1@yourparties',
      title: 'Sam BBQ',
      startsAt: '2026-07-04T21:30:00.000Z',
      now: NOW,
    })!
    expect(ics).toContain('BEGIN:VCALENDAR')
    expect(ics).toContain('DTSTART:20260704T213000Z')
    expect(ics).toContain('DTEND:20260705T003000Z') // +3h
    expect(ics).toContain('SUMMARY:Sam BBQ')
    expect(ics).toContain('END:VCALENDAR')
    // CRLF line endings per RFC 5545
    expect(ics).toContain('\r\n')
  })

  it('escapes RFC 5545 special chars in text fields', () => {
    const ics = buildIcs({
      uid: 'p',
      title: 'Cake, candles; fun\\times',
      startsAt: '2026-07-04T21:30:00.000Z',
      location: '12 Oak St, Flat 3',
      now: NOW,
    })!
    expect(ics).toContain('SUMMARY:Cake\\, candles\\; fun\\\\times')
    expect(ics).toContain('LOCATION:12 Oak St\\, Flat 3')
  })

  // A bare CR (old Mac line ending, or pasted text) would otherwise split a line
  // and corrupt the file for the calendar app, like a bare LF or CRLF.
  it('escapes every newline form, including a bare CR', () => {
    const ics = buildIcs({ uid: 'p', title: 'Line1\rLine2', startsAt: '2026-07-04T21:30:00.000Z', description: 'a\r\nb\nc\rd', now: NOW })!
    expect(ics).toContain('SUMMARY:Line1\\nLine2')
    expect(ics).toContain('DESCRIPTION:a\\nb\\nc\\nd')
    expect(ics.split('\r\n').some((line) => line.includes('\r'))).toBe(false)
  })

  it('omits optional lines when their fields are absent', () => {
    const ics = buildIcs({ uid: 'p', title: 'Party', startsAt: '2026-07-04T21:30:00.000Z', now: NOW })!
    expect(ics).not.toContain('LOCATION:')
    expect(ics).not.toContain('URL:')
    expect(ics).not.toContain('DESCRIPTION:')
  })
})
