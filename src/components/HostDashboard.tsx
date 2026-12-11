import { notFound } from 'next/navigation'
import { cookies } from 'next/headers'
import { loadHostView } from '@/lib/host-view'
import { spotifyEnabled, RESULT_COOKIE } from '@/lib/spotify'
import { spotifyResultCookie } from '@/lib/validation'
import { getSignedInHost } from '@/lib/host-session'
import type { PartyRow, SpotifyResultView } from '@/lib/types'
import { HostAdmin } from '@/components/HostAdmin'
import { SaveToAccount } from '@/components/SaveToAccount'

// Server component shared by the two dashboard routes:
//   /p/[slug]/host/[hostToken] — capability is the 256-bit host link in the URL
//   /p/[slug]/host             — capability is the signed-in owner's session
// The page does the gating; it passes hostToken ('' on the session route, where
// the link never enters the URL or the DOM, and every action resolves the owner
// server-side via hostGuard's session branch). What the dashboard shows comes from
// loadHostView (src/lib/host-view.ts), the one composition every host surface uses;
// only the web's own pieces (the back link, the Spotify flash result) are added here.
export async function HostDashboard({
  slug,
  hostToken,
  party,
}: {
  slug: string
  hostToken: string
  party: PartyRow
}) {
  const view = await loadHostView(party, await getSignedInHost())
  if (!view) notFound()

  // One-time Spotify export result: read the flash cookie (defensively parsed),
  // then cleared client-side via clearSpotifyResult (render can't clear cookies).
  // The durable playlist url / synced_at come free off the party row.
  const rawResult = (await cookies()).get(RESULT_COOKIE)?.value
  let spotifyResult: SpotifyResultView | null = null
  if (rawResult) {
    try {
      const parsed = spotifyResultCookie.safeParse(JSON.parse(rawResult))
      if (parsed.success) spotifyResult = parsed.data
    } catch {
      spotifyResult = null
    }
  }

  return (
    <main className="shell--wide host">
      <HostAdmin
        slug={slug}
        hostToken={hostToken}
        guestUrl={view.guestUrl}
        // Session route (no link in the URL): back goes to My parties; link route:
        // back is the guest view.
        backHref={hostToken === '' ? '/parties' : `/p/${slug}`}
        backLabel={hostToken === '' ? '← All my parties' : '← View as guest'}
        details={view.details}
        whenLabel={view.whenLabel}
        whenRelative={view.whenRelative}
        startsAtInput={view.startsAtInput}
        timeZone={view.timeZone ?? 'Europe/London'}
        items={view.items}
        rsvps={view.rsvps}
        songs={view.songs}
        photos={view.photos}
        announcements={view.announcements}
        spotifyEnabled={spotifyEnabled()}
        spotifyPlaylistUrl={view.spotify.playlistUrl}
        spotifySyncedLabel={view.spotify.syncedLabel}
        spotifyResult={spotifyResult}
        accountCard={
          <SaveToAccount slug={slug} hostToken={hostToken} account={view.account} variant="inline" />
        }
        isOver={view.isOver}
        remindNextYear={view.remindNextYear}
        passOn={view.passOn}
        nextParty={view.nextParty}
        continues={view.continues}
        dateVote={view.dateVote}
      />
    </main>
  )
}
