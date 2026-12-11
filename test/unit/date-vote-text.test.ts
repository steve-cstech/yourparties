import { describe, it, expect } from 'vitest'
import {
  DATE_TBD,
  ITS_ON_SUBJECT,
  datesErrorMessage,
  inviteDescription,
  itsOnMessage,
  votesLabel,
  whenOrTbd,
  youSaidThisWorks,
} from '@/lib/date-vote-text'
import { applyDateVoteOpt, type DateVoteGuestView } from '@/lib/date-vote'
import { sharePayload } from '@/lib/pass-on-text'

// "Find the date" on the web: the words around the vote. Pure, so the browser,
// the server (metadata, the OG card) and the tests share one copy.

describe('whenOrTbd', () => {
  it('a party with a date shows its date', () => {
    expect(whenOrTbd('Sat 5 Dec, 19:00', true)).toBe('Sat 5 Dec, 19:00')
    expect(whenOrTbd('Sat 5 Dec, 19:00', false)).toBe('Sat 5 Dec, 19:00')
  })

  it('a party whose guests are voting on the date says it is to be decided', () => {
    expect(whenOrTbd(null, true)).toBe(DATE_TBD)
    expect(DATE_TBD).toBe('Date to be decided')
  })

  it('a party with no date and no vote shows nothing (as before)', () => {
    expect(whenOrTbd(null, false)).toBeNull()
    expect(whenOrTbd(undefined, false)).toBeNull()
  })
})

describe('inviteDescription (the share preview text)', () => {
  it('is the usual line for a party with a date', () => {
    expect(inviteDescription(false)).toBe('RSVP, claim what to bring and add to the playlist. No account needed.')
  })

  it('asks for a vote while the date is to be decided', () => {
    expect(inviteDescription(true)).toMatch(/^Date to be decided\. /)
    expect(inviteDescription(true)).toMatch(/No account needed\.$/)
  })
})

describe('itsOnMessage', () => {
  const url = 'https://x.test/p/abc'

  it('names the party and the date and ends with the link', () => {
    expect(itsOnMessage({ title: ' Lily’s 7th ', whenLabel: 'Sat 5 Dec, 19:00', url })).toBe(
      `It’s on! Lily’s 7th is on Sat 5 Dec, 19:00. Reply here: ${url}`,
    )
  })

  it('shares cleanly: the sheet gets the words without the link, email gets its own subject', () => {
    const message = itsOnMessage({ title: 'Quiz night', whenLabel: 'Fri 4 Dec, 20:00', url })
    const p = sharePayload({ url, message, subject: ITS_ON_SUBJECT })
    expect(p.copyText).toBe(message)
    expect(p.sheet).toEqual({ title: 'It’s on!', text: 'It’s on! Quiz night is on Fri 4 Dec, 20:00. Reply here:' })
    expect(p.emailHref).toContain(`subject=${encodeURIComponent('It’s on!')}`)
    expect(p.emailHref).toContain(`body=${encodeURIComponent(message)}`)
  })

  it('leaves the pass-on subject as it was when none is given', () => {
    expect(sharePayload({ url, message: `x ${url}` }).sheet?.title).toBe('Who’s hosting next?')
  })
})

describe('votesLabel', () => {
  it('counts votes in words', () => {
    expect(votesLabel(0)).toBe('No votes yet')
    expect(votesLabel(1)).toBe('1 vote')
    expect(votesLabel(4)).toBe('4 votes')
  })
})

describe('youSaidThisWorks', () => {
  const base = { state: 'picked', pickedOptionId: 'b', myOptionIds: ['a', 'b'] } as Pick<
    DateVoteGuestView,
    'state' | 'pickedOptionId' | 'myOptionIds'
  >
  it('asks a guest who ticked the picked date', () => {
    expect(youSaidThisWorks(base)).toBe('You said this works. Are you in?')
  })
  it('stays quiet otherwise', () => {
    expect(youSaidThisWorks({ ...base, myOptionIds: ['a'] })).toBeNull()
    expect(youSaidThisWorks({ ...base, state: 'open' })).toBeNull()
    expect(youSaidThisWorks({ ...base, pickedOptionId: null })).toBeNull()
    expect(youSaidThisWorks(null)).toBeNull()
  })
})

describe('datesErrorMessage (the create page after a refused list)', () => {
  it('is specific, not the generic "check the form"', () => {
    expect(datesErrorMessage).toMatch(/two to six/)
    expect(datesErrorMessage).toMatch(/future/)
  })
})

describe('applyDateVoteOpt (the guest’s saved ticks, before the server answers)', () => {
  const view: DateVoteGuestView = {
    state: 'open',
    options: [
      { id: 'a', startsAt: '2026-12-05T19:00:00.000Z', whenLabel: 'Sat 5 Dec, 19:00', past: false, count: 2, voters: ['Jo', 'Sam'], mine: true },
      { id: 'b', startsAt: '2026-12-12T19:00:00.000Z', whenLabel: 'Sat 12 Dec, 19:00', past: false, count: 1, voters: ['Jo'], mine: false },
    ],
    pickedOptionId: null,
    votersHidden: false,
    myOptionIds: ['a'],
    voterCount: 2,
    timeZone: 'Europe/London',
  }

  it('moves the counts, the names and the mine flags to the new ticks', () => {
    const next = applyDateVoteOpt(view, { ids: ['b'], name: 'Sam' })
    expect(next.options.map((o) => [o.id, o.count, o.voters, o.mine])).toEqual([
      ['a', 1, ['Jo'], false],
      ['b', 2, ['Jo', 'Sam'], true],
    ])
    expect(next.myOptionIds).toEqual(['b'])
    expect(next.voterCount).toBe(2)
  })

  it('a first vote joins the voter count; withdrawing every tick leaves it', () => {
    const fresh = { ...view, options: view.options.map((o) => ({ ...o, mine: false })), myOptionIds: [] }
    expect(applyDateVoteOpt(fresh, { ids: ['a'], name: 'Al' }).voterCount).toBe(3)
    expect(applyDateVoteOpt(view, { ids: [], name: 'Sam' }).voterCount).toBe(1)
  })

  it('adds no names while the host hides the guest list', () => {
    const hidden = { ...view, votersHidden: true, options: view.options.map((o) => ({ ...o, voters: [] })) }
    const next = applyDateVoteOpt(hidden, { ids: ['a', 'b'], name: 'Sam' })
    expect(next.options.map((o) => o.voters)).toEqual([[], []])
    expect(next.options.map((o) => o.count)).toEqual([2, 2])
  })
})
