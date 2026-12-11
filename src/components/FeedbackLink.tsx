// "Tell us how it went": a plain mail link to support@, on the host dashboard and the
// recap (not on /created, where it would compete with sharing the invite). No form
// and nothing stored, so /privacy and /trust stay accurate. The link carries no party
// detail: the host link must never travel in a mail draft, and the person can say
// which party in their own words.
const SUBJECT = { host: 'Feedback from a host', recap: 'How the party went' } as const
const LEAD = {
  host: 'Something confusing, or something missing?',
  recap: 'Did YourParties make this one easier?',
} as const

export function FeedbackLink({ where }: { where: 'host' | 'recap' }) {
  return (
    <p className="hint feedback-line">
      {LEAD[where]}{' '}
      <a href={`mailto:support@yourparties.com?subject=${encodeURIComponent(SUBJECT[where])}`}>Tell us how it went</a>
    </p>
  )
}
