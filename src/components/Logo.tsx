import Link from 'next/link'

// The "pitch in" mark: three overlapping circles (tomato, amber, sage) for guests
// coming together around one party. The circles are separated by a stroke in the
// page colour (--logo-gap, see globals.css) rather than blended, so the overlaps
// stay crisp instead of turning muddy. Decorative: the wordmark beside it carries
// the name.
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      className={className ? `logo-mark ${className}` : 'logo-mark'}
      viewBox="0 0 58 44"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="16" cy="26" r="14" fill="#b42a24" />
      <circle cx="42" cy="26" r="14" fill="#3f6a44" />
      <circle cx="29" cy="16" r="14" fill="#e2a24a" />
    </svg>
  )
}

export function Logo() {
  return (
    <Link href="/" className="logo" aria-label="YourParties home">
      <LogoMark className="logo__mark" />
      <span className="logo__word">YourParties</span>
    </Link>
  )
}

export function BackHome() {
  return (
    <Link href="/" className="back back--home">
      <span aria-hidden="true">←</span>
      <LogoMark className="back__mark" />
      YourParties
    </Link>
  )
}
