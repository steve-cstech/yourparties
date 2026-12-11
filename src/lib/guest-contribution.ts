// "Earn the ask" (PRODUCT.md): a guest is invited to host their own party only
// after a good moment of their own — a reply (any answer, "can't go" included), a
// claim on the bring list, a song, or a vote on the dates — never before. One copy
// of that rule, so the phone's bottom bar and the computer's card can't drift
// apart. Pure and client-safe: it reads only the `mine` flags the guest view
// already carries, never a token.

import type { DateVoteGuestView } from './date-vote'
import type { ItemView, RsvpView, SongView } from './types'

export interface ContributionInput {
  rsvps: RsvpView[]
  items: ItemView[]
  songs: SongView[]
  dateVote: DateVoteGuestView | null
}

export function hasContributed({ rsvps, items, songs, dateVote }: ContributionInput): boolean {
  return (
    rsvps.some((r) => r.mine) ||
    items.some((it) => it.claims.some((c) => c.mine)) ||
    songs.some((s) => s.mine) ||
    (dateVote?.myOptionIds.length ?? 0) > 0
  )
}
