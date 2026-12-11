import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getPartyByHostToken } from '@/lib/parties'
import { ShareButtons } from '@/components/ShareButtons'
import { SaveToAccount } from '@/components/SaveToAccount'
import { CopyHostLink } from '@/components/CopyHostLink'
import { ClearCreateStash } from '@/components/ClearCreateStash'
import { accountStateFor } from '@/lib/host-auth'
import { getSignedInHost } from '@/lib/host-session'
import { coverImgProps } from '@/lib/image-variants'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Party created · YourParties',
  robots: { index: false, follow: false },
}

export default async function CreatedPage({
  params,
}: {
  params: Promise<{ hostToken: string }>
}) {
  const { hostToken } = await params
  const party = await getPartyByHostToken(hostToken)
  if (!party) notFound()

  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
  const guestUrl = `${site}/p/${party.guest_slug}`
  const hostPath = `/p/${party.guest_slug}/host/${hostToken}`
  const hostUrl = `${site}${hostPath}`

  // The host token is deliberately never rendered as text on this page: it appears
  // only as the dashboard href and inside the copy button's handler.
  return (
    <main className="shell">
      {/* The create form's one-trip copy of what was typed (create-form-stash.ts) is done with. */}
      <ClearCreateStash />
      <header className="created-head rise">
        <p className="eyebrow eyebrow--go">It&rsquo;s live</p>
        <h1>Now invite people</h1>
        <p className="muted">Send this link to your group chat. Everyone pitches in from there.</p>
      </header>

      <section className="card share-card rise rise-2" aria-labelledby="share-title">
        <div className="share-card__band">
          {party.cover_image_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="share-card__thumb" {...coverImgProps(party.cover_image_url, 'thumb')} alt="" />
          ) : (
            <div className="share-card__thumb share-card__thumb--swatch" aria-hidden />
          )}
          <div className="share-card__meta">
            <p className="eyebrow">Guest invite · public</p>
            <h2 id="share-title" className="share-card__title">{party.title}</h2>
          </div>
          <a className="link-btn" href={guestUrl} target="_blank" rel="noopener noreferrer">
            Preview
          </a>
        </div>
        <div className="share-card__body">
          <ShareButtons url={guestUrl} share={{ mode: 'host', hostToken }} layout="created" />
        </div>
      </section>

      <section className="card warn host-card rise rise-3" aria-labelledby="host-title">
        <p id="host-title" className="eyebrow eyebrow--warn">Your host link · private</p>
        <p className="host-card__lead">
          This is the only way back into your party. Save it to your email so you never lose it.
        </p>
        <SaveToAccount
          slug={party.guest_slug}
          hostToken={hostToken}
          account={accountStateFor(party.owner_id, await getSignedInHost())}
          variant="inline"
        />
        <CopyHostLink url={hostUrl} dashboardHref={hostPath} />
      </section>

      <p className="created-trust rise rise-4">
        Before you share it: <Link href="/trust">how we treat your guests</Link>
      </p>
    </main>
  )
}
