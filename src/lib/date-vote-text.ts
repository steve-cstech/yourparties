import type { DateVoteGuestView } from './date-vote'

// "Find the date" words: the guest page's date line while the vote is on, the share
// preview, the host's "It's on!" message and the guest's prompt once a date they
// ticked is picked. Pure and client-safe (types only), so the browser, the server
// (metadata, the OG card), the tests and the phone app (one of the modules it
// bundles: keep it free of runtime imports, test/unit/app-shared-modules.test.ts)
// share one copy.

export const DATE_TBD = 'Date to be decided'

/**
 * The date to show: the party's own (formatted server-side), else "Date to be
 * decided" while guests are voting on it, else nothing (a party that never had a
 * date or a vote shows none, as before).
 */
export function whenOrTbd(when: string | null | undefined, dateVote: boolean): string | null {
  if (when) return when
  return dateVote ? DATE_TBD : null
}

const INVITE_LINE = 'RSVP, claim what to bring and add to the playlist. No account needed.'

/** The share preview's description (generateMetadata): it says so while the date is open. */
export function inviteDescription(dateTbd: boolean): string {
  return dateTbd
    ? `${DATE_TBD}. Tick the dates that work, claim what to bring and add to the playlist. No account needed.`
    : INVITE_LINE
}

/** The email subject and share-sheet title for the "It's on!" message. */
export const ITS_ON_SUBJECT = 'It’s on!'

/** The host's message once a date is picked; ends with the guest link, so guests reply there. */
export function itsOnMessage({ title, whenLabel, url }: { title: string; whenLabel: string; url: string }): string {
  return `It’s on! ${title.trim()} is on ${whenLabel}. Reply here: ${url}`
}

export function votesLabel(n: number): string {
  if (n <= 0) return 'No votes yet'
  return n === 1 ? '1 vote' : `${n} votes`
}

/** Above the reply buttons, for a guest who ticked the date the host picked. */
export function youSaidThisWorks(
  vote: Pick<DateVoteGuestView, 'state' | 'pickedOptionId' | 'myOptionIds'> | null | undefined,
): string | null {
  if (!vote || vote.state !== 'picked' || !vote.pickedOptionId) return null
  return vote.myOptionIds.includes(vote.pickedOptionId) ? 'You said this works. Are you in?' : null
}

/** /create?error=dates: the server refused the list of dates to vote on. */
export const datesErrorMessage = 'Check the dates to vote on: offer two to six dates, all in the future, each once.'
