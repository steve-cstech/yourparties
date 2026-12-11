import { parseDateOptions } from '../../src/lib/date-vote'
// The app's copy of the list rules (it can't bundle date-vote.ts). Pure: it imports
// only limits.ts, and jest loads the server's rules from src/lib beside it, as share.test.ts does.
import { dateOptionsField, wallClock } from '../src/dates'

// Far enough ahead (and behind) that the phone's time zone and the UK's never disagree
// about which side of "now" a date is on.
const NOW = new Date()
const day = (n: number, hour = 19) => {
  const d = new Date(NOW)
  d.setDate(d.getDate() + n)
  d.setHours(hour, 0, 0, 0)
  return d
}
const server = (dates: Date[]) => {
  const r = parseDateOptions(dates.map(wallClock).join(','), null, NOW)
  return r.ok ? { ok: true as const } : { ok: false as const, error: r.error }
}
const app = (dates: (Date | null)[]) => {
  const r = dateOptionsField(dates)
  return r.ok ? { ok: true as const } : { ok: false as const, error: r.error }
}

describe('the app checks a date list as the server does', () => {
  const future: [string, Date[]][] = [
    ['none', []],
    ['one', [day(3)]],
    ['two', [day(3), day(4)]],
    ['six', [1, 2, 3, 4, 5, 6].map((n) => day(n))],
    ['seven', [1, 2, 3, 4, 5, 6, 7].map((n) => day(n))],
    ['a repeat', [day(3), day(4), day(3)]],
    ['seven with a repeat', [1, 2, 3, 4, 5, 6, 6].map((n) => day(n))],
  ]
  for (const [name, dates] of future) {
    it(`same result and wording: ${name}`, () => {
      expect(app(dates)).toEqual(server(dates))
    })
  }

  it('skips empty rows, as the server skips blank pieces', () => {
    expect(app([day(3), null, day(4)])).toEqual(server([day(3), day(4)]))
    expect(app([day(3), null])).toEqual(server([day(3)]))
  })

  it('a repeat before a past date: the same message as the server', () => {
    const dates = [day(3), day(3), day(-3)]
    expect(server(dates)).toEqual({ ok: false, error: 'Offer each date only once.' })
    expect(app(dates)).toEqual(server(dates))
  })

  // The server reads the wall-clock as UK time; the phone's clock can be hours either
  // side of that. So whether a date is ahead is the server's call alone: the app never
  // refuses a date as past, and the server's 400 carries the message.
  it('never refuses a date as past, leaving that to the server', () => {
    expect(app([day(-3), day(4)])).toEqual({ ok: true })
    expect(server([day(-3), day(4)])).toEqual({ ok: false, error: 'Pick dates in the future.' })
  })

  it('a phone ahead of the UK: a date already past on the phone still posts', () => {
    // In Tokyo at 02:00 on 23 Nov (17:00 on 22 Nov in the UK), 20:00 on 22 Nov is past
    // on the phone but three hours ahead in the UK, where the server reads it. The app
    // takes no "now" at all, so an hour ago on the phone's clock still posts.
    const picked = [new Date(Date.now() - 60 * 60 * 1000), day(7)]
    expect(app(picked)).toEqual({ ok: true })
  })
})
