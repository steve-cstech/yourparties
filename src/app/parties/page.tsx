import type { Metadata } from 'next'
import Link from 'next/link'
import { getSignedInHost } from '@/lib/host-session'
import { listOwnedParties, type OwnedParty } from '@/lib/host-auth'
import { formatMonthDay, formatWhen, isPartyOver } from '@/lib/datetime'
import { SignOutButton } from '@/components/SignOutButton'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'My parties · YourParties',
  robots: { index: false, follow: false },
}

// The signed-in host's party list — the durable fix for lost host links. Rows are
// fetched strictly by owner_id (never a client-supplied id), and the dashboard
// link is session-based, so no host token appears anywhere on this page.
//
// Like /signin, this renders its anonymous state instead of redirecting to it:
// action-redirect targets must terminate the navigation, or the client router
// can retry-loop between two server-side redirects.
export default async function PartiesPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; signout?: string }>
}) {
  const host = await getSignedInHost()

  if (!host) {
    return (
      <main className="shell">
        <header className="page-head">
          <h1>My parties</h1>
          <p className="muted">All your party links in one place.</p>
        </header>
        <section className="card">
          <h2 className="card__title">Sign in to see your parties</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Hosting doesn&rsquo;t need an account, but signing in keeps every party link together
            here. We&rsquo;ll email you a link. No password.
          </p>
          <Link className="btn btn-primary btn-block" href="/signin">
            Sign in
          </Link>
        </section>
      </main>
    )
  }

  const { saved, signout } = await searchParams
  const parties = await listOwnedParties(host.id)

  // Same split the guest page uses to flip into recap mode. Upcoming: soonest
  // first, undated last. Past: most recent first.
  const now = new Date()
  const time = (p: OwnedParty) => (p.starts_at ? new Date(p.starts_at).getTime() : null)
  const upcoming = parties
    .filter((p) => !isPartyOver(p.starts_at, now))
    .sort((a, b) => (time(a) ?? Infinity) - (time(b) ?? Infinity))
  const past = parties
    .filter((p) => isPartyOver(p.starts_at, now))
    .sort((a, b) => (time(b) ?? 0) - (time(a) ?? 0))

  return (
    <main className="shell parties">
      <header className="parties__head">
        <div>
          <h1>My parties</h1>
          <div className="parties__who">
            {host.email} · <SignOutButton variant="link" />
          </div>
        </div>
        <Link className="btn btn-primary" href="/create">
          + New party
        </Link>
      </header>

      {signout === 'failed' && (
        <p className="error" role="alert">
          We couldn&rsquo;t sign you out just now. Please try again.
        </p>
      )}
      {saved === '1' && (
        <p className="ok" role="status">
          Saved to your account. It&rsquo;ll be here whenever you need it.
        </p>
      )}
      {saved === 'taken' && (
        <p className="error" role="status">
          That party is already saved to another account, so it isn&rsquo;t listed here.
        </p>
      )}

      {parties.length === 0 ? (
        <section className="card">
          <h2 className="card__title">No parties saved yet</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Create a party while signed in, or save an existing one from its host dashboard,
            and it&rsquo;ll show up here, links included.
          </p>
          <Link className="btn btn-primary btn-block" href="/create">
            Throw your first party
          </Link>
        </section>
      ) : (
        <>
          {upcoming.length > 0 && (
            <>
              <p className="section-label">Upcoming</p>
              <section className="card party-list" aria-label="Upcoming parties">
                {upcoming.map((p) => (
                  <PartyRow key={p.guest_slug} party={p} past={false} />
                ))}
              </section>
            </>
          )}
          {past.length > 0 && (
            <>
              <p className="section-label">Past</p>
              <section className="card party-list" aria-label="Past parties">
                {past.map((p) => (
                  <PartyRow key={p.guest_slug} party={p} past />
                ))}
              </section>
            </>
          )}
        </>
      )}

      <p className="muted parties__foot">
        <Link href="/account/delete">Delete my account</Link>
      </p>
    </main>
  )
}

function PartyRow({ party, past }: { party: OwnedParty; past: boolean }) {
  const date = formatMonthDay(party.starts_at, party.time_zone)
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
  const meta = past
    ? `${party.going_count} came · ${n(party.photo_count, 'photo', 'photos')}`
    : `${formatWhen(party.starts_at, party.time_zone) ?? 'Date TBC'} · ${party.going_count} going · ${n(party.open_items, 'item open', 'items open')}`
  const tile = (
    <span className={past ? 'party-row__date party-row__date--past' : 'party-row__date'} aria-hidden>
      <span className="party-row__mon">{date?.mon ?? ''}</span>
      <span className="party-row__day">{date?.day ?? 'TBC'}</span>
    </span>
  )
  const text = (
    <span className="party-row__text">
      <span className="party-row__title">{party.title}</span>
      <span className="party-row__meta">{meta}</span>
    </span>
  )

  if (past) {
    return (
      <div className="party-row">
        {tile}
        {text}
        {/* Remix: /create?from= pre-fills from this party and copies its
            bring-list. The creator owns the origin, so it's correctly
            NOT counted as a guest→host conversion. */}
        <Link className="btn btn-ghost btn-sm" href={`/create?from=${party.guest_slug}`}>
          Throw another like this
        </Link>
      </div>
    )
  }

  // Session dashboard: the owner's signed-in session is the capability, so the
  // host link never appears in this page. The whole row is the link.
  return (
    <Link
      className="party-row party-row--link"
      href={`/p/${party.guest_slug}/host`}
      aria-label={`${party.title}, Open`}
    >
      {tile}
      {text}
      <span className="party-row__open" aria-hidden>
        Open ›
      </span>
    </Link>
  )
}
