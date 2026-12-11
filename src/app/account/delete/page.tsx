import type { Metadata } from 'next'
import Link from 'next/link'
import { BackHome } from '@/components/Logo'
import { SignOutButton } from '@/components/SignOutButton'
import { getSignedInHost } from '@/lib/host-session'
import { listOwnedParties } from '@/lib/host-auth'
import { signedInRecently } from '@/lib/host-account'
import { formatWhen, isPartyOver } from '@/lib/datetime'
import { deleteMyAccount } from '@/actions/account'
import { errorMessageFor } from './errors'

export const dynamic = 'force-dynamic'
// Covers deleteMyAccount too: a page's maxDuration applies to the server actions
// it uses. 60s only takes effect on Pro (Hobby is capped lower); the parallel
// purge in deleteAccount is what keeps a big account inside Hobby's limit.
export const maxDuration = 60

export const metadata: Metadata = {
  title: 'Delete your account · YourParties',
  robots: { index: false, follow: false },
}

// Account deletion on the web. Linked from My parties, and the URL given to
// Google Play as the web deletion link, so it must work for a signed-out visitor
// too: sign in first, then confirm. Deleting needs a session under 10 minutes old
// (signedInRecently); an older one is asked to sign in again.
//
// Like /signin and /parties this renders every state and never redirects: it is
// the target of deleteMyAccount's redirects, and an action-redirect target that
// redirects again sends the client router into a retry loop.

export default async function DeleteAccountPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>
}) {
  const host = await getSignedInHost()
  const { error } = await searchParams
  const errorMessage = errorMessageFor(error)

  const whatGoes = (
    <ul>
      <li>your account and its email address, and any Google or Apple sign-in linked to it;</li>
      <li>
        every party saved to it, with everything on them: RSVPs, claims, songs, photos, host updates
        and guests&rsquo; email addresses. Their guest links and host links stop
        working, for everyone you shared them with.
      </li>
    </ul>
  )

  return (
    <main className="shell">
      <header className="page-head">
        <BackHome />
        <h1>Delete your account</h1>
        <p className="muted">This can&rsquo;t be undone.</p>
      </header>
      {errorMessage && (
        <p className="error" role="alert">
          {errorMessage}
        </p>
      )}

      {!host ? (
        <section className="card">
          <h2 className="card__title">Sign in to delete your account</h2>
          <div className="prose">
            <p>To make sure it&rsquo;s you, sign in first. Deleting your account permanently removes:</p>
            {whatGoes}
            <p>
              Once you&rsquo;re signed in, open My parties and choose &ldquo;Delete my account&rdquo;, or come
              back to this page.
            </p>
          </div>
          <Link className="btn btn-primary btn-block" href="/signin">
            Sign in
          </Link>
        </section>
      ) : !signedInRecently(host) ? (
        <section className="card">
          <h2 className="card__title">Sign in again to continue</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            You&rsquo;re signed in as {host.email}. To keep your account safe, deleting it needs a fresh
            sign-in from the last 10 minutes. This signs you out, then you can sign in and come back here.
          </p>
          <SignOutButton block then="signin">
            Sign in again
          </SignOutButton>
        </section>
      ) : (
        <ConfirmDelete hostId={host.id} email={host.email} whatGoes={whatGoes} />
      )}
    </main>
  )
}

async function ConfirmDelete({ hostId, email, whatGoes }: { hostId: string; email: string; whatGoes: React.ReactNode }) {
  const parties = await listOwnedParties(hostId)
  const upcoming = parties.filter((p) => !isPartyOver(p.starts_at))
  return (
    <section className="card warn">
      <h2 className="card__title">Delete {email}</h2>
      <div className="prose">
        <p>This permanently removes:</p>
        {whatGoes}
        {parties.length === 0 ? (
          <p>No parties are saved to this account.</p>
        ) : (
          <p>
            That&rsquo;s {parties.length} {parties.length === 1 ? 'party' : 'parties'}
            {upcoming.length > 0 ? `, ${upcoming.length} of them still to come:` : '.'}
          </p>
        )}
        {upcoming.length > 0 && (
          <ul>
            {upcoming.map((p) => (
              <li key={p.guest_slug}>
                <strong>{p.title}</strong>, {formatWhen(p.starts_at, p.time_zone) ?? 'date TBC'}, {p.going_count} going
              </li>
            ))}
          </ul>
        )}
        <p>
          We keep anonymous usage counts, which carry no names or email addresses, and, if this address
          ever unsubscribed, our do-not-email list, so we keep honouring it.
        </p>
      </div>
      <form action={deleteMyAccount}>
        <label className="label" htmlFor="confirm-account-delete">
          Type <strong>DELETE</strong> to confirm
        </label>
        <input
          id="confirm-account-delete"
          name="confirm"
          className="input"
          autoComplete="off"
          placeholder="DELETE"
          required
        />
        <button className="btn btn-danger btn-block" type="submit" style={{ marginTop: 10 }}>
          Delete my account and parties
        </button>
      </form>
    </section>
  )
}
