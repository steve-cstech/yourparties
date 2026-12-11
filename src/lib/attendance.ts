import type { RsvpStatus } from './types'

// The single definition of "how many are going" = SUM(party_size) over status==='yes'
// RSVPs. Shared by the guest page, board, recap, and host dashboard so the headcount
// can't drift between surfaces. Accepts the minimal shape both RsvpView and raw rows
// satisfy. (countAttending in parties.ts is the DB-side SUM for the OG card, which
// never loads the RSVP list.)
export function sumGoing(rsvps: { status: RsvpStatus; party_size: number }[]): number {
  return rsvps.filter((r) => r.status === 'yes').reduce((sum, r) => sum + r.party_size, 0)
}
