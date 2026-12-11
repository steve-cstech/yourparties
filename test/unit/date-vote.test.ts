import { describe, it, expect } from 'vitest'
import {
  parseDateOption,
  parseDateOptions,
  dateVoteState,
  tallyDateVotes,
  hideVoters,
  dateVoteGuestView,
  dateVoteHostView,
  type DateOptionRow,
  type DateVoteRow,
} from '@/lib/date-vote'
import { partyStartToUtc, toDatetimeLocalValue } from '@/lib/datetime'
import { MAX_DATE_OPTIONS } from '@/lib/limits'
import { APP_CREATE_KEYS, createPartyInput, appCreatePartyInput, dateOptionInstants } from '@/lib/validation'

const NOW = new Date('2026-11-22T12:00:00Z')
const iso = (s: string) => partyStartToUtc(s) as string

describe('parseDateOptions', () => {
  it('reads a comma-joined field of datetimes as UK wall-clock, like the create form, sorted', () => {
    const r = parseDateOptions('2026-12-12T19:00, 2026-12-05T19:30', null, NOW)
    expect(r).toEqual({ ok: true, startsAt: [iso('2026-12-05T19:30'), iso('2026-12-12T19:00')] })
  })

  it('accepts an instant with an offset as-is', () => {
    const r = parseDateOptions('2026-12-05T19:00:00Z,2026-12-06T19:00:00+01:00', null, NOW)
    expect(r).toEqual({ ok: true, startsAt: ['2026-12-05T19:00:00.000Z', '2026-12-06T18:00:00.000Z'] })
  })

  it('ignores empty pieces (a blank row in the form)', () => {
    expect(parseDateOptions('2026-12-05T19:00,,2026-12-06T19:00,', null, NOW).ok).toBe(true)
  })

  it('refuses fewer than two and more than six', () => {
    expect(parseDateOptions('', null, NOW)).toMatchObject({ ok: false, error: expect.stringMatching(/at least two/) })
    expect(parseDateOptions(undefined, null, NOW)).toMatchObject({ ok: false })
    expect(parseDateOptions('2026-12-05T19:00', null, NOW)).toMatchObject({ ok: false, error: expect.stringMatching(/at least two/) })
    const seven = Array.from({ length: MAX_DATE_OPTIONS + 1 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}T19:00`)
    expect(parseDateOptions(seven.join(','), null, NOW)).toMatchObject({ ok: false, error: expect.stringMatching(/at most six/) })
    expect(parseDateOptions(seven.slice(0, 6).join(','), null, NOW).ok).toBe(true)
  })

  it('refuses something that is not a date and time', () => {
    expect(parseDateOptions('2026-12-05T19:00,next friday', null, NOW)).toMatchObject({ ok: false, error: expect.stringMatching(/date and time/) })
    expect(parseDateOptions('2026-12-05T19:00,2026-13-40T99:99', null, NOW)).toMatchObject({ ok: false })
  })

  it('refuses a past date, and now itself', () => {
    expect(parseDateOptions('2026-11-01T19:00,2026-12-05T19:00', null, NOW)).toMatchObject({ ok: false, error: expect.stringMatching(/future/) })
    expect(parseDateOptions(`${NOW.toISOString()},2026-12-05T19:00`, null, NOW)).toMatchObject({ ok: false })
  })

  it('refuses the same moment twice, however it is written', () => {
    expect(parseDateOptions('2026-12-05T19:00,2026-12-05T19:00:00Z', null, NOW)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/once/),
    })
  })
})

describe('parseDateOption', () => {
  it('reads one future date', () => {
    expect(parseDateOption('2026-12-05T19:00', null, NOW)).toEqual({ ok: true, startsAt: iso('2026-12-05T19:00') })
    expect(parseDateOption('', null, NOW)).toMatchObject({ ok: false })
    expect(parseDateOption('nope', null, NOW)).toMatchObject({ ok: false })
    expect(parseDateOption('2026-11-01T19:00', null, NOW)).toMatchObject({ ok: false })
  })
})

const opt = (id: string, startsAt: string): DateOptionRow => ({ id, starts_at: startsAt })
const FUTURE_A = '2026-12-05T19:00:00.000Z'
const FUTURE_B = '2026-12-12T19:00:00.000Z'
const PAST = '2026-11-01T19:00:00.000Z'

describe('dateVoteState', () => {
  it('is picked once the party has a date', () => {
    expect(dateVoteState(FUTURE_A, [opt('a', FUTURE_A)], NOW)).toBe('picked')
  })
  it('is open while there is no date and an option is still ahead', () => {
    expect(dateVoteState(null, [opt('p', PAST), opt('a', FUTURE_A)], NOW)).toBe('open')
  })
  it('is closed when every option has passed (or there are none)', () => {
    expect(dateVoteState(null, [opt('p', PAST)], NOW)).toBe('closed')
    expect(dateVoteState(null, [], NOW)).toBe('closed')
  })
})

const vote = (id: string, option: string, token: string, name: string): DateVoteRow => ({
  id,
  option_id: option,
  guest_token: token,
  guest_name: name,
})

describe('tallyDateVotes', () => {
  const options = [opt('b', FUTURE_B), opt('a', FUTURE_A), opt('p', PAST)]
  const votes = [vote('v1', 'a', 't1', 'Ava'), vote('v2', 'b', 't1', 'Ava'), vote('v3', 'a', 't2', 'Ben')]

  it('counts each option in date order, with voters by name and the viewer’s ticks', () => {
    const t = tallyDateVotes(options, votes, 't2', NOW)
    expect(t.map((o) => o.id)).toEqual(['p', 'a', 'b'])
    expect(t[1]).toMatchObject({ id: 'a', count: 2, voters: ['Ava', 'Ben'], mine: true, past: false, startsAt: FUTURE_A })
    expect(t[2]).toMatchObject({ id: 'b', count: 1, voters: ['Ava'], mine: false })
    expect(t[0]).toMatchObject({ id: 'p', count: 0, voters: [], mine: false, past: true })
    expect(t[1].whenLabel).toMatch(/Sat 5 Dec/)
  })

  it('marks nothing mine without a viewer', () => {
    expect(tallyDateVotes(options, votes, null, NOW).some((o) => o.mine)).toBe(false)
  })

  it('never carries a token', () => {
    expect(JSON.stringify(tallyDateVotes(options, votes, 't1', NOW))).not.toMatch(/t1|t2/)
  })
})

describe('hideVoters', () => {
  it('drops the names and keeps the counts', () => {
    const t = tallyDateVotes([opt('a', FUTURE_A)], [vote('v1', 'a', 't1', 'Ava')], 't1', NOW)
    expect(hideVoters(t)).toEqual([{ ...t[0], voters: [] }])
    expect(hideVoters(t)[0]).toMatchObject({ count: 1, mine: true })
  })
})

describe('dateVoteGuestView', () => {
  const options = [opt('a', FUTURE_A), opt('b', FUTURE_B)]
  const votes = [vote('v1', 'a', 't1', 'Ava'), vote('v3', 'a', 't2', 'Ben'), vote('v4', 'b', 't2', 'Ben')]

  it('is null for a party with no options', () => {
    expect(dateVoteGuestView({ startsAt: null, guestListVisible: true }, [], [], null, NOW)).toBeNull()
  })

  it('gives the state, the tallies, the viewer’s ticks and how many have voted', () => {
    const v = dateVoteGuestView({ startsAt: null, guestListVisible: true }, options, votes, 't2', NOW)
    expect(v).toMatchObject({ state: 'open', pickedOptionId: null, votersHidden: false, myOptionIds: ['a', 'b'], voterCount: 2 })
    expect(v?.options[0].voters).toEqual(['Ava', 'Ben'])
  })

  it('hides names (not counts) when the host hides the guest list', () => {
    const v = dateVoteGuestView({ startsAt: null, guestListVisible: false }, options, votes, 't1', NOW)
    expect(v?.votersHidden).toBe(true)
    expect(v?.options.map((o) => [o.count, o.voters])).toEqual([[2, []], [1, []]])
    expect(JSON.stringify(v)).not.toMatch(/Ava|Ben/)
  })

  it('names the picked option', () => {
    const v = dateVoteGuestView({ startsAt: FUTURE_B, guestListVisible: true }, options, votes, 't2', NOW)
    expect(v).toMatchObject({ state: 'picked', pickedOptionId: 'b' })
    // A date the host typed in that was never offered picks no option.
    expect(dateVoteGuestView({ startsAt: '2027-01-01T19:00:00.000Z', guestListVisible: true }, options, votes, null, NOW)?.pickedOptionId).toBeNull()
  })
})

describe('dateVoteHostView', () => {
  const options = [opt('a', FUTURE_A), opt('b', FUTURE_B)]
  const votes = [vote('v1', 'a', 't1', 'Ava'), vote('v3', 'a', 't2', 'Ben')]
  const keyFor = (t: string) => `k-${t}`

  it('is null with no options', () => {
    expect(dateVoteHostView(null, [], [], keyFor, NOW)).toBeNull()
  })

  it('gives every voter by name with their vote id and opaque key, whatever the guest-list switch', () => {
    const v = dateVoteHostView(null, options, votes, keyFor, NOW)
    expect(v?.options[0].voters).toEqual([
      { name: 'Ava', voteId: 'v1', guestKey: 'k-t1' },
      { name: 'Ben', voteId: 'v3', guestKey: 'k-t2' },
    ])
    expect(v).toMatchObject({ state: 'open', canPick: true, canAddOption: true, canReopen: false, voterCount: 2 })
    expect(JSON.stringify(v)).not.toMatch(/"t1"|"t2"/)
  })

  it('can reopen a picked vote only while an option is still ahead, and adds options only while open', () => {
    const picked = dateVoteHostView(FUTURE_A, options, votes, keyFor, NOW)
    expect(picked).toMatchObject({ state: 'picked', pickedOptionId: 'a', canPick: false, canAddOption: false, canReopen: true })
    const allPast = dateVoteHostView(FUTURE_A, [opt('p', PAST)], [], keyFor, NOW)
    expect(allPast?.canReopen).toBe(false)
  })

  it('stops offering to add once six dates are up', () => {
    const six = Array.from({ length: MAX_DATE_OPTIONS }, (_, i) => opt(`o${i}`, `2026-12-${10 + i}T19:00:00.000Z`))
    expect(dateVoteHostView(null, six, [], keyFor, NOW)?.canAddOption).toBe(false)
  })
})

describe('the create form’s date_options field', () => {
  const base = { title: 'When suits?', template_key: 'custom' }
  const inDays = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10) + 'T19:00'

  it('parses to UTC instants, earliest first', () => {
    const r = createPartyInput.safeParse({ ...base, date_options: `${inDays(9)},${inDays(3)}` })
    expect(r.success && dateOptionInstants(r.data)).toEqual([iso(inDays(3)), iso(inDays(9))])
  })

  it('reads the list in the form’s time_zone', () => {
    const r = createPartyInput.safeParse({ ...base, time_zone: 'America/New_York', date_options: `${inDays(9)},${inDays(3)}` })
    const ny = (s: string) => partyStartToUtc(s, 'America/New_York') as string
    expect(r.success && dateOptionInstants(r.data)).toEqual([ny(inDays(3)), ny(inDays(9))])
    // An unknown zone is read as London, never a refusal.
    const bad = createPartyInput.safeParse({ ...base, time_zone: 'Mars/Base', date_options: `${inDays(9)},${inDays(3)}` })
    expect(bad.success && dateOptionInstants(bad.data)).toEqual([iso(inDays(3)), iso(inDays(9))])
  })

  it('says the list is not ahead by the zone’s clock', () => {
    // A time that is still ahead in London but already past in Sydney (+10 vs +0/+1).
    const soonLondon = new Date(Date.now() + 5 * 3600_000)
    const wall = (tz: string) => toDatetimeLocalValue(soonLondon.toISOString(), tz)
    const ok = parseDateOptions(`${wall('Europe/London')},${inDays(3)}`, 'Europe/London')
    expect(ok.ok).toBe(true)
    const syd = parseDateOptions(`${wall('Europe/London')},${inDays(3)}`, 'Australia/Sydney')
    // 5h ahead in London read as Sydney wall time is ~5-10h earlier than now: past.
    expect(syd.ok).toBe(false)
  })

  it('is absent when not sent, and invalid input when the list is bad', () => {
    const none = createPartyInput.safeParse(base)
    expect(none.success && dateOptionInstants(none.data)).toBeUndefined()
    const one = createPartyInput.safeParse({ ...base, date_options: inDays(3) })
    expect(one.success).toBe(false)
    expect(one.error?.issues[0]?.message).toMatch(/at least two/)
  })

  it('the app’s create schema reads it the same way, and an old app build that never sends it is unaffected', () => {
    const app = { ...base, template_key: 'custom' }
    const r = appCreatePartyInput.safeParse({ ...app, date_options: `${inDays(9)},${inDays(3)}` })
    expect(r.success && dateOptionInstants(r.data)).toEqual([iso(inDays(3)), iso(inDays(9))])
    const old = appCreatePartyInput.safeParse(app)
    expect(old.success && dateOptionInstants(old.data)).toBeUndefined()
    const one = appCreatePartyInput.safeParse({ ...app, date_options: inDays(3) })
    expect(one.error?.issues[0]?.message).toMatch(/at least two/)
  })

  it('is one of the app’s create keys', () => {
    expect(APP_CREATE_KEYS).toContain('date_options')
  })
})
