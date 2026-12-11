import { earlyTime, isEarly, parseWallClock, ukWhen, wallClock } from '../src/dates'

test('wallClock pads and uses local components', () => {
  expect(wallClock(new Date(2026, 6, 4, 19, 5))).toBe('2026-07-04T19:05')
  expect(wallClock(new Date(2026, 0, 2, 0, 0))).toBe('2026-01-02T00:00')
})

test('parseWallClock round-trips and rejects junk', () => {
  const d = new Date(2026, 6, 4, 19, 5)
  expect(parseWallClock(wallClock(d))?.getTime()).toBe(d.getTime())
  for (const bad of ['', 'tomorrow', '2026-07-04', '2026-07-04 19:05', '2026-02-31T10:00', '2026-07-04T25:00'])
    expect(parseWallClock(bad)).toBeNull()
})

test('ukWhen shows day first with a 24-hour clock, whatever the phone language', () => {
  expect(ukWhen(new Date(2026, 10, 27, 19, 0))).toBe('Fri 27 Nov 2026, 19:00')
  expect(ukWhen(new Date(2027, 0, 2, 9, 5))).toBe('Sat 2 Jan 2027, 09:05')
})

test('isEarly: a time from midnight up to 06:59 is early, 07:00 is not', () => {
  expect(isEarly(new Date(2026, 11, 16, 6, 59))).toBe(true)
  expect(isEarly(new Date(2026, 11, 16, 0, 0))).toBe(true)
  expect(isEarly(new Date(2026, 11, 16, 7, 0))).toBe(false)
  expect(isEarly(new Date(2026, 11, 16, 17, 0))).toBe(false)
})

test('earlyTime picks the first early date and skips empty rows', () => {
  const five = new Date(2026, 11, 16, 5, 0)
  const three = new Date(2026, 11, 17, 3, 0)
  expect(earlyTime([null, new Date(2026, 11, 15, 19, 0), five, three])).toBe(five)
  expect(earlyTime([null, new Date(2026, 11, 15, 19, 0)])).toBeNull()
  expect(earlyTime([])).toBeNull()
})
