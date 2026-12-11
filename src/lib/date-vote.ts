// "Find the date" (0041_date_vote.sql): guests tick every date that works for them
// before the host fixes one. Pure and client-safe: no I/O, no server imports, so the
// browser, the server and the tests share one copy of the rules.
//
// The rules: voting is open while the party has no date (starts_at is null) and at
// least one option is still ahead. Picking writes the party's starts_at from one
// option (the pickDate op, only while it is null), which closes the vote; reopening
// sets it back to null. A guest view never carries a guest token — only a `mine`
// flag — and loses the voters' names when the host has hidden the guest list.

import { DEFAULT_TZ, formatWhen, partyStartToUtc } from './datetime'
import { MAX_DATE_OPTIONS, MIN_DATE_OPTIONS } from './limits'

export type DateVoteState = 'open' | 'closed' | 'picked'

/** One offered date, as stored (date_options). */
export interface DateOptionRow {
  id: string
  starts_at: string
}

/** One guest's tick on one option, as stored (date_votes). Server-side only. */
export interface DateVoteRow {
  id: string
  option_id: string
  guest_token: string
  guest_name: string
}

/** One option's tally as a guest sees it. */
export interface DateOptionView {
  id: string
  startsAt: string
  // Formatted on the server, like every date (datetime.ts).
  whenLabel: string
  past: boolean
  count: number
  // Voters' names in the order they voted; empty when the host hides the guest list.
  voters: string[]
  // The viewer ticked it.
  mine: boolean
}

export interface DateVoteGuestView {
  state: DateVoteState
  options: DateOptionView[]
  // The option the party's date was picked from (null while open, or when the host
  // set a date that wasn't offered).
  pickedOptionId: string | null
  votersHidden: boolean
  myOptionIds: string[]
  // How many guests have voted (distinct).
  voterCount: number
  // The zone the offered times are in (Europe/London when the party has none).
  timeZone: string
}

/** A voter on the host's dashboard: their name, the vote's id (a removeGuest handle) and the opaque guestKey. */
export interface HostDateVoter {
  name: string
  voteId: string
  guestKey: string
}

export type HostDateOptionView = Omit<DateOptionView, 'voters' | 'mine'> & { voters: HostDateVoter[] }

export interface HostDateVoteView {
  state: DateVoteState
  options: HostDateOptionView[]
  pickedOptionId: string | null
  voterCount: number
  // An option can be picked (voting is open).
  canPick: boolean
  // Another date can be offered (no date picked yet, fewer than six).
  canAddOption: boolean
  // A picked date can go back to a vote (some option is still ahead).
  canReopen: boolean
}

type Parsed<T> = { ok: true } & T
type Refused = { ok: false; error: string }

const NOT_A_DATE = 'Each date needs a date and time.'
const NOT_AHEAD = 'Pick dates in the future.'

/** One offered date: a datetime the create form would accept (partyStartToUtc), still ahead. */
export function parseDateOption(
  raw: string | null | undefined,
  tz?: string | null,
  now: Date = new Date(),
): Parsed<{ startsAt: string }> | Refused {
  const startsAt = partyStartToUtc(raw, tz)
  if (!startsAt) return { ok: false, error: NOT_A_DATE }
  if (new Date(startsAt).getTime() <= now.getTime()) return { ok: false, error: NOT_AHEAD }
  return { ok: true, startsAt }
}

/**
 * The create form's dates: one comma-joined field (a form keeps only the last of a
 * repeated key, and app bodies are strings) of two to six datetimes, each read in the
 * party's zone `tz` as the party date is, each in the future, none twice. Blank pieces (an empty row) are
 * skipped. Returned as UTC instants, earliest first.
 */
export function parseDateOptions(
  raw: string | null | undefined,
  tz?: string | null,
  now: Date = new Date(),
): Parsed<{ startsAt: string[] }> | Refused {
  const pieces = (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  if (pieces.length < MIN_DATE_OPTIONS) return { ok: false, error: 'Offer at least two dates to vote on.' }
  if (pieces.length > MAX_DATE_OPTIONS) return { ok: false, error: 'Offer at most six dates to vote on.' }
  const out: string[] = []
  for (const piece of pieces) {
    const one = parseDateOption(piece, tz, now)
    if (!one.ok) return one
    if (out.includes(one.startsAt)) return { ok: false, error: 'Offer each date only once.' }
    out.push(one.startsAt)
  }
  return { ok: true, startsAt: out.toSorted() }
}

const ahead = (startsAt: string, now: Date) => new Date(startsAt).getTime() > now.getTime()

/** Where the vote is: picked once the party has a date, open while an option is ahead, else closed. */
export function dateVoteState(partyStartsAt: string | null, options: Pick<DateOptionRow, 'starts_at'>[], now: Date = new Date()): DateVoteState {
  if (partyStartsAt) return 'picked'
  return options.some((o) => ahead(o.starts_at, now)) ? 'open' : 'closed'
}

const byDate = (a: DateOptionRow, b: DateOptionRow) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime()

/**
 * Per option, earliest first: how many ticked it, who (by name, in the order given),
 * and whether the viewer did. Never a token.
 */
export function tallyDateVotes(
  options: DateOptionRow[],
  votes: DateVoteRow[],
  viewerToken: string | null,
  now: Date = new Date(),
  tz?: string | null,
): DateOptionView[] {
  return options.toSorted(byDate).map((o) => {
    const mine = votes.filter((v) => v.option_id === o.id)
    return {
      id: o.id,
      startsAt: o.starts_at,
      whenLabel: formatWhen(o.starts_at, tz) ?? '',
      past: !ahead(o.starts_at, now),
      count: mine.length,
      voters: mine.map((v) => v.guest_name),
      mine: !!viewerToken && mine.some((v) => v.guest_token === viewerToken),
    }
  })
}

/** The tallies without names: for a party whose host hides who's coming. Counts stay. */
export function hideVoters<T extends { voters: unknown[] }>(tallies: T[]): T[] {
  return tallies.map((t) => ({ ...t, voters: [] }))
}

function pickedOption(partyStartsAt: string | null, options: DateOptionRow[]): string | null {
  if (!partyStartsAt) return null
  const at = new Date(partyStartsAt).getTime()
  return options.find((o) => new Date(o.starts_at).getTime() === at)?.id ?? null
}

const voterCount = (votes: DateVoteRow[]) => new Set(votes.map((v) => v.guest_token)).size

/** The guest page's date vote, or null for a party that never offered dates. */
export function dateVoteGuestView(
  party: { startsAt: string | null; guestListVisible: boolean },
  options: DateOptionRow[],
  votes: DateVoteRow[],
  viewerToken: string | null,
  now: Date = new Date(),
  tz?: string | null,
): DateVoteGuestView | null {
  if (!options.length) return null
  const tallies = tallyDateVotes(options, votes, viewerToken, now, tz)
  return {
    state: dateVoteState(party.startsAt, options, now),
    options: party.guestListVisible ? tallies : hideVoters(tallies),
    pickedOptionId: pickedOption(party.startsAt, options),
    votersHidden: !party.guestListVisible,
    myOptionIds: tallies.filter((t) => t.mine).map((t) => t.id),
    voterCount: voterCount(votes),
    timeZone: tz || DEFAULT_TZ,
  }
}

/**
 * The host dashboard's date vote, or null with no options: every voter by name
 * whatever the guest-list switch (the host sees who's coming either way), each with
 * the vote's id and the opaque guestKey (keyFor), never the token.
 */
export function dateVoteHostView(
  partyStartsAt: string | null,
  options: DateOptionRow[],
  votes: DateVoteRow[],
  keyFor: (guestToken: string) => string,
  now: Date = new Date(),
  tz?: string | null,
): HostDateVoteView | null {
  if (!options.length) return null
  const state = dateVoteState(partyStartsAt, options, now)
  const tallies = tallyDateVotes(options, votes, null, now, tz)
  return {
    state,
    options: tallies.map(({ voters: _names, mine: _mine, ...t }) => ({
      ...t,
      voters: votes
        .filter((v) => v.option_id === t.id)
        .map((v) => ({ name: v.guest_name, voteId: v.id, guestKey: keyFor(v.guest_token) })),
    })),
    pickedOptionId: pickedOption(partyStartsAt, options),
    voterCount: voterCount(votes),
    canPick: state === 'open',
    canAddOption: !partyStartsAt && options.length < MAX_DATE_OPTIONS,
    canReopen: state === 'picked' && options.some((o) => ahead(o.starts_at, now)),
  }
}

/**
 * The guest's saved ticks applied to their view before the server answers (the
 * DateVote component's useOptimistic): counts, the viewer's own name and the mine
 * flags move to the new set. Names are added only while the list is shown; the
 * revalidated page replaces all of it a moment later.
 */
export function applyDateVoteOpt(view: DateVoteGuestView, action: { ids: string[]; name: string }): DateVoteGuestView {
  const ids = new Set(action.ids)
  const name = action.name.trim()
  const options = view.options.map((o) => {
    const now = ids.has(o.id)
    if (now === o.mine) return o
    let voters = o.voters
    if (!view.votersHidden) {
      if (now) voters = [...voters, name]
      else {
        const at = voters.lastIndexOf(name)
        voters = at > -1 ? voters.toSpliced(at, 1) : voters
      }
    }
    return { ...o, mine: now, count: Math.max(0, o.count + (now ? 1 : -1)), voters }
  })
  const wasVoter = view.myOptionIds.length > 0
  const isVoter = ids.size > 0
  return {
    ...view,
    options,
    myOptionIds: options.filter((o) => o.mine).map((o) => o.id),
    voterCount: Math.max(0, view.voterCount + (isVoter ? 1 : 0) - (wasVoter ? 1 : 0)),
  }
}
