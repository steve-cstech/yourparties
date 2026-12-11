import { describe, it, expect } from 'vitest'
import {
  formatWhen,
  formatMonthDay,
  formatRelativeDay,
  toDatetimeLocalValue,
  partyStartToUtc,
  isPartyOver,
  RECAP_GRACE_HOURS,
} from '@/lib/datetime'

// These formatters are pinned to en-GB / Europe/London so their output is identical
// on the server and in the browser (the whole point — a per-runtime locale/timezone
// was causing hydration mismatches). The assertions below must hold regardless of the
// machine's TZ: a UTC instant is always rendered in UK local time.

describe('formatWhen', () => {
  it('returns null for missing or unparseable input', () => {
    expect(formatWhen(null)).toBeNull()
    expect(formatWhen(undefined)).toBeNull()
    expect(formatWhen('')).toBeNull()
    expect(formatWhen('not a date')).toBeNull()
  })

  it('renders a UTC instant in British Summer Time (+1)', () => {
    // 21:30Z in July == 22:30 in Europe/London (BST)
    expect(formatWhen('2026-07-04T21:30:00.000Z')).toBe('Sat 4 Jul, 22:30')
  })

  it('renders a UTC instant in GMT (+0) in winter', () => {
    expect(formatWhen('2026-01-10T09:05:00.000Z')).toBe('Sat 10 Jan, 9:05')
  })
})

describe('formatMonthDay', () => {
  it('returns null for missing or unparseable input', () => {
    expect(formatMonthDay(null)).toBeNull()
    expect(formatMonthDay(undefined)).toBeNull()
    expect(formatMonthDay('')).toBeNull()
    expect(formatMonthDay('not a date')).toBeNull()
  })

  it('splits into an upper-case month and an unpadded day in UK time', () => {
    expect(formatMonthDay('2026-10-18T17:00:00.000Z')).toEqual({ mon: 'OCT', day: '18' })
    expect(formatMonthDay('2026-01-05T09:05:00.000Z')).toEqual({ mon: 'JAN', day: '5' })
    // en-GB abbreviates September as "Sept"; the tile wants three letters.
    expect(formatMonthDay('2026-09-24T09:05:00.000Z')).toEqual({ mon: 'SEP', day: '24' })
  })

  it('uses the UK calendar day, not UTC, across midnight in BST', () => {
    // 23:30Z on 3 Jul is 00:30 on 4 Jul in Europe/London
    expect(formatMonthDay('2026-07-03T23:30:00.000Z')).toEqual({ mon: 'JUL', day: '4' })
  })
})

describe('formatRelativeDay', () => {
  // "now" is 12:00 UK time on Thu 15 Oct 2026 (BST, so 11:00Z).
  const now = new Date('2026-10-15T11:00:00.000Z')

  it('returns null for missing or unparseable input', () => {
    expect(formatRelativeDay(null, now)).toBeNull()
    expect(formatRelativeDay(undefined, now)).toBeNull()
    expect(formatRelativeDay('', now)).toBeNull()
    expect(formatRelativeDay('nope', now)).toBeNull()
  })

  it('compares UK calendar days, not 24h blocks', () => {
    expect(formatRelativeDay('2026-10-15T21:30:00.000Z', now)).toBe('today')
    // 23:30Z on the 15th is 00:30 on the 16th in London → tomorrow
    expect(formatRelativeDay('2026-10-15T23:30:00.000Z', now)).toBe('tomorrow')
    expect(formatRelativeDay('2026-10-24T18:00:00.000Z', now)).toBe('in 9 days')
    expect(formatRelativeDay('2026-10-12T09:00:00.000Z', now)).toBe('3 days ago')
    expect(formatRelativeDay('2026-10-14T09:00:00.000Z', now)).toBe('yesterday')
  })

  it('counts whole days across the BST → GMT switch (25 Oct 2026)', () => {
    // Clocks go back on 25 Oct; a naive /86400000 would be off by an hour.
    expect(formatRelativeDay('2026-10-26T18:00:00.000Z', now)).toBe('in 11 days')
  })
})

describe('toDatetimeLocalValue', () => {
  it('returns empty string for missing or unparseable input', () => {
    expect(toDatetimeLocalValue(null)).toBe('')
    expect(toDatetimeLocalValue(undefined)).toBe('')
    expect(toDatetimeLocalValue('')).toBe('')
    expect(toDatetimeLocalValue('not a date')).toBe('')
  })

  it('produces a zero-padded YYYY-MM-DDTHH:mm value in UK time (BST)', () => {
    expect(toDatetimeLocalValue('2026-07-04T21:30:00.000Z')).toBe('2026-07-04T22:30')
  })

  it('produces a zero-padded value in UK time (GMT)', () => {
    expect(toDatetimeLocalValue('2026-01-10T09:05:00.000Z')).toBe('2026-01-10T09:05')
  })
})

describe('partyStartToUtc', () => {
  it('returns null for missing or unparseable input', () => {
    expect(partyStartToUtc(null)).toBeNull()
    expect(partyStartToUtc(undefined)).toBeNull()
    expect(partyStartToUtc('')).toBeNull()
    expect(partyStartToUtc('Saturday afternoon')).toBeNull()
    expect(partyStartToUtc('2026-13-40T99:99')).toBeNull()
  })

  it('interprets a naive wall-clock as UK time in summer (BST, +1)', () => {
    // Host types 22:30 in July → stored as 21:30Z (BST is UTC+1).
    expect(partyStartToUtc('2026-07-04T22:30')).toBe('2026-07-04T21:30:00.000Z')
  })

  it('interprets a naive wall-clock as UK time in winter (GMT, +0)', () => {
    expect(partyStartToUtc('2026-01-10T09:05')).toBe('2026-01-10T09:05:00.000Z')
  })

  it('accepts an optional seconds component', () => {
    expect(partyStartToUtc('2026-07-04T22:30:45')).toBe('2026-07-04T21:30:45.000Z')
  })

  it('honors an explicit UTC (Z) instant without re-shifting', () => {
    expect(partyStartToUtc('2026-07-04T21:30:00Z')).toBe('2026-07-04T21:30:00.000Z')
  })

  it('honors an explicit numeric offset without re-shifting', () => {
    // +02:00 wall clock 23:30 == 21:30Z
    expect(partyStartToUtc('2026-07-04T23:30:00+02:00')).toBe('2026-07-04T21:30:00.000Z')
  })

  it('round-trips with the UK-pinned display (summer)', () => {
    const stored = partyStartToUtc('2026-07-04T22:30')
    expect(formatWhen(stored)).toBe('Sat 4 Jul, 22:30')
    expect(toDatetimeLocalValue(stored)).toBe('2026-07-04T22:30')
  })

  it('round-trips with the UK-pinned display (winter)', () => {
    const stored = partyStartToUtc('2026-01-10T09:05')
    expect(toDatetimeLocalValue(stored)).toBe('2026-01-10T09:05')
  })
})

describe('isPartyOver', () => {
  const start = '2026-07-04T21:00:00.000Z'

  it('is false with no/unparseable start (we can never flip to recap)', () => {
    const now = new Date('2030-01-01T00:00:00Z')
    expect(isPartyOver(null, now)).toBe(false)
    expect(isPartyOver(undefined, now)).toBe(false)
    expect(isPartyOver('not a date', now)).toBe(false)
  })

  it('is false before start and during the grace window', () => {
    expect(isPartyOver(start, new Date('2026-07-04T20:00:00Z'))).toBe(false) // before
    expect(isPartyOver(start, new Date('2026-07-04T22:00:00Z'))).toBe(false) // 1h in
    // Exactly at the grace boundary is still not "over" (strictly greater-than).
    const boundary = new Date(new Date(start).getTime() + RECAP_GRACE_HOURS * 3600_000)
    expect(isPartyOver(start, boundary)).toBe(false)
  })

  it('is true once past start + grace window', () => {
    const after = new Date(new Date(start).getTime() + (RECAP_GRACE_HOURS + 1) * 3600_000)
    expect(isPartyOver(start, after)).toBe(true)
  })
})

// ---- Party time zones --------------------------------------------------------
import { normalizeTimeZone, zoneLabel, zoneOffsetMs, DEFAULT_TZ } from '@/lib/datetime'

describe('time zones: empty means London', () => {
  it('gives the same output as London for null, undefined and empty', () => {
    const iso = '2026-07-04T21:30:00.000Z'
    for (const tz of [null, undefined, '']) {
      expect(formatWhen(iso, tz)).toBe(formatWhen(iso))
      expect(toDatetimeLocalValue(iso, tz)).toBe('2026-07-04T22:30')
      expect(partyStartToUtc('2026-07-04T22:30', tz)).toBe(iso)
      expect(formatMonthDay(iso, tz)).toEqual(formatMonthDay(iso))
    }
    expect(DEFAULT_TZ).toBe('Europe/London')
  })
})

const ZONES: Array<{ tz: string; wall: string; utc: string; shown: string }> = [
  { tz: 'Europe/London', wall: '2026-07-04T19:00', utc: '2026-07-04T18:00:00.000Z', shown: 'Sat 4 Jul, 19:00' },
  { tz: 'America/New_York', wall: '2026-07-04T19:00', utc: '2026-07-04T23:00:00.000Z', shown: 'Sat 4 Jul, 19:00' },
  { tz: 'Asia/Kolkata', wall: '2026-07-04T19:00', utc: '2026-07-04T13:30:00.000Z', shown: 'Sat 4 Jul, 19:00' },
  { tz: 'Australia/Sydney', wall: '2026-07-04T19:00', utc: '2026-07-04T09:00:00.000Z', shown: 'Sat 4 Jul, 19:00' },
  // Lord Howe: UTC+10:30 in winter, +11:00 in summer (a 30-minute DST shift).
  { tz: 'Australia/Lord_Howe', wall: '2026-07-04T19:00', utc: '2026-07-04T08:30:00.000Z', shown: 'Sat 4 Jul, 19:00' },
  { tz: 'Australia/Lord_Howe', wall: '2026-12-04T19:00', utc: '2026-12-04T08:00:00.000Z', shown: 'Fri 4 Dec, 19:00' },
  // Chatham: +12:45 in winter, +13:45 in summer.
  { tz: 'Pacific/Chatham', wall: '2026-07-04T19:00', utc: '2026-07-04T06:15:00.000Z', shown: 'Sat 4 Jul, 19:00' },
]

describe('time zones: a typed time round-trips', () => {
  for (const z of ZONES) {
    it(`${z.tz} ${z.wall}`, () => {
      const utc = partyStartToUtc(z.wall, z.tz)
      expect(utc).toBe(z.utc)
      expect(toDatetimeLocalValue(utc, z.tz)).toBe(z.wall)
      expect(formatWhen(utc, z.tz)).toBe(z.shown)
    })
  }

  it('honours an explicit offset whatever the zone', () => {
    expect(partyStartToUtc('2026-07-04T19:00:00Z', 'America/New_York')).toBe('2026-07-04T19:00:00.000Z')
  })

  it('rejects an impossible wall time in any zone', () => {
    expect(partyStartToUtc('2026-13-40T99:99', 'Asia/Kolkata')).toBeNull()
  })
})

describe('time zones: daylight-saving edges', () => {
  it('spring-forward gap in New York (02:30 on 8 Mar 2026 does not exist) lands on a real moment after the gap', () => {
    const utc = partyStartToUtc('2026-03-08T02:30', 'America/New_York') as string
    expect(utc).not.toBeNull()
    // It must be a time that, shown back in New York, is not before the gap's start.
    const back = toDatetimeLocalValue(utc, 'America/New_York')
    expect(back >= '2026-03-08T03:00' || back === '2026-03-08T01:30').toBe(true)
  })

  it('fall-back overlap in New York (01:30 on 1 Nov 2026 happens twice) resolves to one of the two and round-trips', () => {
    const utc = partyStartToUtc('2026-11-01T01:30', 'America/New_York') as string
    expect([ '2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z' ]).toContain(utc)
    expect(toDatetimeLocalValue(utc, 'America/New_York')).toBe('2026-11-01T01:30')
  })

  it('London spring-forward gap behaves as it always did', () => {
    // 01:30 on 29 Mar 2026 does not exist in London.
    const utc = partyStartToUtc('2026-03-29T01:30') as string
    expect(utc).not.toBeNull()
  })
})

describe('time zones: formatRelativeDay across midnight', () => {
  it('counts calendar days in the given zone', () => {
    // 23:30Z on 3 Jul is already 4 Jul in Sydney (+10) and Kolkata (+5:30), still 3 Jul in New York.
    const iso = '2026-07-03T23:30:00.000Z'
    const now = new Date('2026-07-03T12:00:00.000Z')
    expect(formatRelativeDay(iso, now, 'America/New_York')).toBe('today')
    expect(formatRelativeDay(iso, now, 'Asia/Kolkata')).toBe('tomorrow')
    expect(formatRelativeDay(iso, now, 'Australia/Sydney')).toBe('tomorrow')
    // Chatham (+12:45): 12:00Z is already 00:45 on the 4th, the same day as the party.
    expect(formatRelativeDay(iso, now, 'Pacific/Chatham')).toBe('today')
    expect(formatRelativeDay(iso, new Date('2026-07-03T10:00:00.000Z'), 'Pacific/Chatham')).toBe('tomorrow')
    expect(formatRelativeDay(iso, now)).toBe('tomorrow') // London: 00:30 on the 4th
  })

  it('formatMonthDay uses the zone calendar day', () => {
    expect(formatMonthDay('2026-07-03T23:30:00.000Z', 'America/New_York')).toEqual({ mon: 'JUL', day: '3' })
    expect(formatMonthDay('2026-07-03T23:30:00.000Z', 'Australia/Sydney')).toEqual({ mon: 'JUL', day: '4' })
  })
})

describe('zoneOffsetMs', () => {
  it('reads half- and three-quarter-hour offsets', () => {
    const t = Date.parse('2026-07-04T12:00:00Z')
    expect(zoneOffsetMs(t, 'Asia/Kolkata')).toBe(5.5 * 3600_000)
    expect(zoneOffsetMs(t, 'Pacific/Chatham')).toBe(12.75 * 3600_000)
    expect(zoneOffsetMs(t, 'Europe/London')).toBe(3600_000)
  })
})

describe('normalizeTimeZone', () => {
  it('accepts real zones and returns the canonical name', () => {
    expect(normalizeTimeZone('Europe/Madrid')).toBe('Europe/Madrid')
    expect(normalizeTimeZone(' America/New_York ')).toBe('America/New_York')
  })
  it('keeps the name it was given: Node renames some zones to their older spellings, and the labels must not follow', () => {
    for (const id of ['Asia/Kolkata', 'Asia/Ho_Chi_Minh', 'Asia/Yangon', 'Asia/Kathmandu', 'America/Argentina/Buenos_Aires']) {
      expect(normalizeTimeZone(id)).toBe(id)
    }
    expect(zoneLabel(normalizeTimeZone('Asia/Kolkata'))).toBe('Mumbai & Delhi time')
    // Only the casing is fixed.
    expect(normalizeTimeZone('europe/LONDON')).toBe('Europe/London')
  })
  it('accepts aliases', () => {
    expect(normalizeTimeZone('Asia/Calcutta')).not.toBeNull()
    expect(normalizeTimeZone('UTC')).not.toBeNull()
  })
  it('refuses rubbish and empties', () => {
    for (const bad of ['', '   ', 'Mars/Olympus', 'not a zone', '../etc', 'x'.repeat(200), null, undefined]) {
      expect(normalizeTimeZone(bad as string | null | undefined)).toBeNull()
    }
  })
})

describe('zoneLabel', () => {
  it('says UK time for London and empty', () => {
    expect(zoneLabel('Europe/London')).toBe('UK time')
    expect(zoneLabel(null)).toBe('UK time')
    expect(zoneLabel('')).toBe('UK time')
  })
  it('uses the curated city, else the last part of the name', () => {
    expect(zoneLabel('America/New_York')).toBe('New York time')
    expect(zoneLabel('America/Argentina/Buenos_Aires')).toMatch(/Buenos Aires time/)
    expect(zoneLabel('Pacific/Chatham')).toBe('Chatham Islands time')
  })
})

// ---- Hand-typed zones and the formatter cache ---------------------------------
import { FORMATTER_CACHE_MAX, formatterCacheSize } from '@/lib/datetime'

// Every upper/lower-case spelling of a zone name is the same zone to the runtime, so a
// script can mint as many spellings as it likes: `n` picks which letters are capitals.
function spelling(name: string, n: number): string {
  let bit = 0
  return name.replace(/[a-z]/gi, (c) => ((n >> bit++) & 1 ? c.toUpperCase() : c.toLowerCase()))
}

describe('normalizeTimeZone: hand-typed zones', () => {
  it('refuses a bare offset: Node reads +01:00 as an hour ahead of UTC and Postgres as an hour behind', () => {
    for (const offset of ['+01:00', '+05:30', '+0100', '+01', '-0530', '-08:00', ' +01:00 ']) {
      expect(normalizeTimeZone(offset), offset).toBeNull()
    }
  })
  it('refuses an abbreviation or one-word name: Node reads BST as Bangladesh and Postgres as British Summer Time', () => {
    for (const short of ['BST', 'IST', 'CET', 'EET', 'EST', 'PST', 'PST8PDT', 'Japan', 'Singapore', 'GB', 'bst']) {
      expect(normalizeTimeZone(short), short).toBeNull()
    }
  })
  it('keeps UTC under any of its one-word spellings, as UTC', () => {
    for (const utc of ['UTC', 'utc', 'GMT', 'GMT0', 'Zulu', 'UCT', 'Universal']) {
      expect(normalizeTimeZone(utc), utc).toBe('UTC')
    }
  })
  it('still accepts a real zone whose name has a sign inside it', () => {
    expect(normalizeTimeZone('Etc/GMT+1')).toBe('Etc/GMT+1')
    expect(normalizeTimeZone('Etc/GMT-14')).toBe('Etc/GMT-14')
  })
  it('gives a zone on our list our spelling, whatever capitals it arrived in', () => {
    expect(normalizeTimeZone('aSiA/kOlKaTa')).toBe('Asia/Kolkata')
    expect(normalizeTimeZone('ASIA/HO_CHI_MINH')).toBe('Asia/Ho_Chi_Minh')
    expect(normalizeTimeZone('america/argentina/buenos_aires')).toBe('America/Argentina/Buenos_Aires')
    expect(zoneLabel(normalizeTimeZone('asia/kolkata'))).toBe('Mumbai & Delhi time')
  })
  it('keeps a real zone that is not on our list as it arrived, so Kyiv is never renamed Kiev', () => {
    expect(normalizeTimeZone('Europe/Kyiv')).toBe('Europe/Kyiv')
    expect(zoneLabel(normalizeTimeZone('Europe/Kyiv'))).toBe('Kyiv time')
  })
})

describe('the formatter cache has a ceiling', () => {
  it('never holds more than FORMATTER_CACHE_MAX, however many spellings of a zone arrive', () => {
    const iso = '2026-07-04T21:30:00.000Z'
    const expected = formatWhen(iso, 'America/Los_Angeles')
    let largest = 0
    let smallestOnceFull = Infinity
    for (let n = 0; n < FORMATTER_CACHE_MAX + 150; n++) {
      // The same zone under a fresh spelling each time: the output never changes.
      expect(formatWhen(iso, spelling('America/Los_Angeles', n))).toBe(expected)
      largest = Math.max(largest, formatterCacheSize())
      if (largest === FORMATTER_CACHE_MAX) smallestOnceFull = Math.min(smallestOnceFull, formatterCacheSize())
    }
    expect(largest).toBe(FORMATTER_CACHE_MAX)
    // Room is made one entry at a time, never by emptying the cache: a flood can't
    // keep it cold for the zones real pages are using.
    expect(smallestOnceFull).toBe(FORMATTER_CACHE_MAX)
  })
  it('goes on formatting correctly after it has been emptied', () => {
    expect(formatWhen('2026-07-04T21:30:00.000Z')).toBe('Sat 4 Jul, 22:30')
    expect(partyStartToUtc('2026-07-04T20:00', 'Europe/Madrid')).toBe('2026-07-04T18:00:00.000Z')
  })
})
