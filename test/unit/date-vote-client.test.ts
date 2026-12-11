import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// "Find the date" in the browser. The runner has no DOM, so the wiring is pinned on
// the source (as food-needs-client.test.ts does); the behaviour is checked in a
// browser, and the words and the optimistic tally in date-vote-text.test.ts.
const read = (file: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/${file}`, import.meta.url)), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')

describe('GuestBoard', () => {
  const code = read('components/GuestBoard.tsx')

  it('shows the vote in place of the reply buttons until a date is set', () => {
    expect(code).toMatch(/dateVote && dateVote\.state !== 'picked' \? \(\s*<DateVote[\s\S]*?\) : \(\s*<RsvpWidget/)
  })

  it('gives the reply buttons the "you said this works" line', () => {
    expect(code).toContain('lead={rsvpLead}')
  })

  it('once a date is picked, a guest can still take their name off the dates (the privacy page promises it)', () => {
    expect(code).toMatch(/dateVote\?\.state === 'picked' && \(\s*<ClearMyDates slug=\{slug\} vote=\{dateVote\}/)
  })
})

describe('DateVote', () => {
  const code = read('components/DateVote.tsx')

  it('each date is a toggle button in a group, not a radio', () => {
    expect(code).toContain('role="group"')
    expect(code).toContain('aria-pressed={on}')
    expect(code).not.toMatch(/type="radio"|role="radiogroup"/)
  })

  it('a busy Save and an untickable date stay focusable (aria-disabled, never disabled)', () => {
    expect(code).toContain('aria-disabled={pending || undefined}')
    expect(code).not.toMatch(/\sdisabled=\{/)
  })

  it('saves the whole set through setDateVotes, optimistically, with errors in a LiveError', () => {
    expect(code).toMatch(/addOpt\(\{ ids, name \}\)[\s\S]*?setDateVotes\(fd\)/)
    expect(code).toContain("fd.set('option_ids', ids.join(','))")
    expect(code).toContain('<LiveError error={error}')
  })

  // Only that the names come from the payload: that the server strips them when the
  // host hides the guest list is test/integration/date-vote.test.ts (votersHidden).
  it('renders voters’ names only from the payload’s voters', () => {
    expect(code).toContain('o.voters.length > 0')
  })

  it('the name field shows whatever the vote’s state, so a claim can always ask for a name', () => {
    expect(code).not.toMatch(/open && \(askName \|\| nameError\)/)
    expect(code).toMatch(/\{\(askName \|\| nameError\) && \(\s*<>\s*<input[\s\S]*?id=\{nameInputId\}/)
  })

  it('every date passed: a guest who ticked can still clear their dates', () => {
    const closed = code.slice(code.indexOf('datevote__opts--closed'))
    expect(closed).toContain('<ClearMyDates slug={slug} vote={vote}')
    const clear = code.slice(code.indexOf('export function ClearMyDates'))
    expect(clear).toMatch(/fd\.set\('option_ids', ''\)[\s\S]*?setDateVotes\(fd\)/)
    expect(clear).toContain('Clear my dates')
    // The button goes once the dates are cleared; the confirmation takes focus.
    expect(clear).toMatch(/tabIndex=\{-1\} ref=\{focusOnMount\}/)
  })
})

describe('the guest page', () => {
  const code = read('app/p/[slug]/page.tsx')

  it('reads its date line from whenOrTbd, the tested helper the share card uses', () => {
    expect(code).toContain('const whenLine = whenOrTbd(when, !!dateVote)')
    expect(code).toMatch(/\{dateTbd && \(\s*<li className="invite__fact--desktop">[\s\S]*?\{DATE_TBD\}/)
  })

  it('the share card says the date is to be decided while the guests vote', () => {
    expect(read('app/p/[slug]/opengraph-image.tsx')).toContain('whenOrTbd(formatWhen(party.starts_at, party.time_zone), await awaitingDateVote(party))')
  })
})

describe('the create form', () => {
  const code = read('components/CreatePartyForm.tsx')

  it('posts the dates as one comma-joined field and checks them with the server’s rules first', () => {
    expect(code).toContain('name="date_options"')
    expect(code).toMatch(/parseDateOptions\(joined, zone\)[\s\S]*?e\.preventDefault\(\)/)
    expect(code).toContain('Not sure when? Let guests vote')
  })
})

describe('HostAdmin "Find the date"', () => {
  const code = read('components/HostAdmin.tsx')

  it('asks before removing a date, since its votes go with it', () => {
    const body = code.slice(code.indexOf('const removeDateOption'), code.indexOf('const reopenDateVote'))
    expect(body).toMatch(/window\.confirm\([\s\S]*?hostRemoveDateOption/)
  })

  it('shares the "It’s on!" message with its own subject', () => {
    expect(code).toMatch(/message=\{itsOnMessage\([\s\S]*?subject=\{ITS_ON_SUBJECT\}/)
  })

  it('the last date can’t be removed, so its card (and the focus fallback) never vanishes under the host', () => {
    expect(code).toMatch(/\{dateVote\.options\.length > 1 && \(\s*<button[\s\S]{0,80}className="link-btn"\s*data-date-remove/)
  })

  it('every date control uses the one busy key and stays focusable', () => {
    expect(code.match(/aria-disabled=\{isBusy\('dates'\) \|\| undefined\}/g)?.length).toBeGreaterThanOrEqual(4)
  })
})
