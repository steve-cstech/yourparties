import Link from 'next/link'

// Rendered by the root layout on every route, so the legal pages are reachable from
// anywhere a guest can enter — including a party page they landed on from a share
// link, which is where photos and email addresses are actually collected. "My
// parties" is here for the same reason: a host who lost their host link will
// re-enter via a guest link, not via the landing page.
export function SiteFooter() {
  return (
    <footer className="site-footer">
      <nav aria-label="Site">
        <Link href="/parties">My parties</Link>
        <span aria-hidden="true"> · </span>
        <Link href="/privacy">Privacy</Link>
        <span aria-hidden="true"> · </span>
        <Link href="/trust">How we treat your guests</Link>
        <span aria-hidden="true"> · </span>
        <Link href="/assistants">AI assistants</Link>
        <span aria-hidden="true"> · </span>
        <Link href="/terms">Terms</Link>
        <span aria-hidden="true"> · </span>
        <Link href="/support">Support</Link>
      </nav>
      <p>© {new Date().getFullYear()} YourParties</p>
    </footer>
  )
}
