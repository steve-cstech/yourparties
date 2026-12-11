import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getPartyPublic } from '@/lib/parties'
import { photoOnParty } from '@/lib/reports'
import { photoIdParam } from '@/lib/validation'
import { photoImgProps } from '@/lib/image-variants'
import { ReportForm } from '@/components/ReportForm'

// Report this party — or, with ?photo=<id> from the photo wall, one photo on it.
// Reachable from a link at the foot of every guest page, so it works for someone
// who landed straight on a shared link and has no account.
export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Report a party · YourParties',
  // Nothing here should ever be indexed or followed.
  robots: { index: false, follow: false },
}

// The photo, only if it's on THIS party. Anything else — malformed, unknown,
// another party's — falls back to the party report. The UUID check runs first: a
// malformed id would otherwise make Postgres throw on the uuid cast.
async function reportedPhoto(partyId: string, raw: string | undefined) {
  const id = photoIdParam.safeParse(raw)
  return id.success ? photoOnParty(partyId, id.data) : null
}

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ photo?: string | string[] }>
}) {
  const { slug } = await params
  const { photo } = await searchParams
  const party = await getPartyPublic(slug)
  if (!party) notFound()
  const reported = await reportedPhoto(party.id, typeof photo === 'string' ? photo : undefined)

  return (
    <main className="shell">
      <header className="page-head">
        <Link href={`/p/${slug}`} className="back">
          ← {party.title}
        </Link>
        <h1>{reported ? 'Report this photo' : 'Report this party'}</h1>
        <p className="muted">
          Tell us what&rsquo;s wrong with {reported && 'this photo from '}&ldquo;{party.title}&rdquo;.
          Reports go to a human, and the host is never told who reported them.
        </p>
      </header>
      {reported && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          className="report-photo"
          {...photoImgProps(reported.image_url, 'report')}
          alt="The photo you're reporting"
          decoding="async"
        />
      )}
      <ReportForm slug={slug} photoId={reported?.id} />
    </main>
  )
}
