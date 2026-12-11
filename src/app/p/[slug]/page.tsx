import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { lookupPartyPublic, loadGuestData, getPhotos, awaitingDateVote } from '@/lib/parties'
import { listAnnouncements } from '@/lib/announcements'
import { formatWhen, isPartyOver } from '@/lib/datetime'
import { sumGoing } from '@/lib/attendance'
import { suggestedPerPersonPence, formatPence } from '@/lib/money'
import { getGuestToken, getGuestName } from '@/lib/identity'
import { GuestBoard } from '@/components/GuestBoard'
import { CreateYourOwnCta } from '@/components/CreateYourOwnCta'
import { AddToCalendar } from '@/components/AddToCalendar'
import { HostUpdates } from '@/components/HostUpdates'
import { PartyRecap } from '@/components/PartyRecap'
import { Poller } from '@/components/Poller'
import { IconCalendar, IconPin } from '@/components/icons'
import { ViewTracker } from '@/components/ViewTracker'
import { InviteMedia } from '@/components/InviteMedia'
import { YourTimeNote } from '@/components/YourTimeNote'
import { partyJsonLd } from '@/lib/json-ld'
import { DATE_TBD, inviteDescription, whenOrTbd, youSaidThisWorks } from '@/lib/date-vote-text'
import { hostDisplayName } from '@/lib/host-name'
import { nextPartyHeading, passOnCta, recapCtaSurface } from '@/lib/pass-on-text'
import { coverImgProps } from '@/lib/image-variants'
import type { ReactNode } from 'react'

// Reads cookies + live data per request; never statically cache.
export const dynamic = 'force-dynamic'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  // Party pages are never listed by search engines: the title is often a child's
  // name and the location a home address. noindex controls listing, not fetching,
  // so share-link unfurls and assistants opening a page for their user still work.
  // A promise on /trust, so keep it on every branch.
  const robots = { index: false, follow: false }
  // A failed read (after one retry) is not a missing party: a neutral title, while
  // the page itself shows the error boundary.
  const party = await lookupPartyPublic(slug).catch(() => undefined)
  if (party === undefined) return { title: 'YourParties', robots }
  if (!party) return { title: 'Party not found · YourParties', robots }
  const title = `${party.title} · you're invited`
  // While the guests are voting on the date, the preview says so (the card image too).
  const description = inviteDescription(await awaitingDateVote(party))
  return {
    title,
    description,
    robots,
    // The dynamic opengraph-image.tsx sibling supplies the card image automatically;
    // summary_large_image makes the unfurl a full-width designed invite.
    openGraph: { title, description, type: 'website' },
    twitter: { card: 'summary_large_image', title, description },
  }
}

export default async function GuestPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const token = await getGuestToken(slug)
  const loaded = await loadGuestData(slug, token)
  if (!loaded) notFound()

  const { data } = loaded
  const { party } = data
  const initialName = (await getGuestName()) ?? ''
  const tz = party.time_zone
  const when = formatWhen(party.starts_at, tz)
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
  const guestUrl = `${site}/p/${slug}`
  // For assistants reading the page for their user. Safe only while the page is
  // noindex — see src/lib/json-ld.ts.
  const jsonLd = (
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: partyJsonLd(party, guestUrl) }} />
  )

  // After the event (start + grace window) the page flips to recap mode: the second
  // viral moment. force-dynamic means this switches on the next request, no caching.
  if (isPartyOver(party.starts_at)) {
    const photos = await getPhotos(party.id, token)
    const attendees = data.rsvps.filter((r) => r.status === 'yes')
    // "Your turn next": while the host is passing it on, the one call to action (the
    // desktop card and the mobile bar) asks the guest to host the next one; the
    // party that carries it on is linked only if its host left that ticked.
    const passOn = passOnCta(data.passOn, party.title)
    const next = data.nextParty
    const nextParty = next
      ? { heading: nextPartyHeading(next.hostName), title: next.title, when: formatWhen(next.startsAt, next.timeZone), slug: next.slug }
      : null
    // Same rule as the live page's "who's coming": the headcount always shows, the
    // names only if the host left the list visible. Stripped here, on the server, so a
    // hidden list never reaches the client payload. (Claim names in "Thanks for
    // bringing" stay, as they do next to the live bring-list.)
    return (
      <main className="shell--wide guest">
        {jsonLd}
        <ViewTracker slug={slug} />
        <PartyRecap
          slug={slug}
          title={party.title}
          when={when}
          url={guestUrl}
          media={
            <InviteMedia
              templateKey={party.template_key}
              startsAt={party.starts_at}
              timeZone={tz}
              recap
              photo={
                party.cover_image_url ? (
                  <img {...coverImgProps(party.cover_image_url, 'invite')} alt="" fetchPriority="high" />
                ) : null
              }
            />
          }
          spotifyPlaylistUrl={party.spotify_playlist_url}
          initialName={initialName}
          attendees={party.guest_list_visible ? attendees : []}
          headcount={sumGoing(attendees)}
          items={data.items}
          songs={data.songs}
          photos={photos}
          passOn={passOn}
          nextParty={nextParty}
        />
        <div className="sticky-cta--mobile">
          <CreateYourOwnCta
            slug={slug}
            surface={recapCtaSurface(passOn)}
            variant="sticky"
            afterParty
            passOn={passOn}
          />
        </div>
        <Poller />
      </main>
    )
  }
  const attending = sumGoing(data.rsvps)
  // Host updates (newest first). The one thing on the page that can change after a
  // guest has read it, so it renders above the board, before the fold.
  const announcements = await listAnnouncements(party.id)
  const suggestedPence = suggestedPerPersonPence(party.cost_total_pence, attending)

  // "Find the date": while the guests vote, the date line says it's to be decided
  // (formatted here, like every date) and the reply buttons wait for a date.
  const dateVote = data.dateVote ?? null
  const whenLine = whenOrTbd(when, !!dateVote)
  const dateTbd = !when && !!whenLine

  const typedHost = party.host_name?.trim() || null
  const canAddToCalendar = !!party.starts_at
  const place = party.location_text?.trim() ?? ''
  const hostName = hostDisplayName(party.title, party.host_name)

  // The invitation card's cover + body, server-rendered and handed to
  // GuestBoard, which appends the RSVP region inside the same card. Dates are
  // formatted here, once (see datetime.ts); the client never re-derives them.
  // Facts are two rows on desktop and one combined line on mobile — both are
  // in the DOM, CSS hides one per breakpoint (screen readers follow display).
  const invite: ReactNode = (
    <>
      <InviteMedia
        templateKey={party.template_key}
        startsAt={party.starts_at}
        timeZone={tz}
        photo={
          party.cover_image_url ? (
            // The cover is the guest page's LCP image: fetch it ahead of the scripts.
            <img {...coverImgProps(party.cover_image_url, 'invite')} alt="" fetchPriority="high" />
          ) : null
        }
      />
      <div className="invite__body">
        <h1 className="invite__title">{party.title}</h1>
        {/* Only a name the host typed: the title-word guess ("Friday Games Night"
            → "Friday") is fine for "Friday's updates" but not for a byline. */}
        {typedHost && <p className="invite__host">Hosted by {typedHost}</p>}
        <ul className="invite__facts">
          {(whenLine || place) && (
            <li className="invite__fact--mobile">
              {/* A place with no date gets the pin, as on desktop. */}
              {whenLine ? <IconCalendar /> : <IconPin />}
              <span>
                {whenLine}
                {whenLine && place && ' · '}
                {place}
                {canAddToCalendar && when && (
                  <>
                    {' · '}
                    <AddToCalendar slug={slug} variant="link" />
                  </>
                )}
                {party.starts_at && when && <YourTimeNote startsAt={party.starts_at} timeZone={tz} />}
              </span>
            </li>
          )}
          {dateTbd && (
            <li className="invite__fact--desktop">
              <IconCalendar />
              <span>{DATE_TBD}</span>
            </li>
          )}
          {when && (
            <li className="invite__fact--desktop">
              <IconCalendar />
              <span>
                {when}
                {canAddToCalendar && (
                  <>
                    {' · '}
                    <AddToCalendar slug={slug} variant="link" />
                  </>
                )}
                {party.starts_at && <YourTimeNote startsAt={party.starts_at} timeZone={tz} />}
              </span>
            </li>
          )}
          <li className="invite__fact--desktop">
            <IconPin />
            {place ? <span>{place}</span> : <span className="muted">Place to be confirmed</span>}
          </li>
        </ul>
        {party.vibe && <p className="invite__vibe">{party.vibe}</p>}
      </div>
    </>
  )

  // Host updates (newest first) sit above the board.
  const boardTop: ReactNode = (
    <>
      {announcements.length > 0 && (
        <HostUpdates hostName={hostName ?? 'The host'} updates={announcements} timeZone={tz} />
      )}
    </>
  )

  const boardBottom: ReactNode = (
    <p className="report-link">
      <Link href={`/p/${slug}/report`}>Report this party</Link>
    </p>
  )

  // Chip-in: the amount only exists with both a total and someone going
  // (suggestedPerPersonPence refuses to divide by zero); the disclaimer rides
  // on the link's title and one hint line under the actions.
  const chipInLabel =
    party.payment_url && suggestedPence != null && party.cost_total_pence != null
      ? formatPence(suggestedPence)
      : null
  const chipInBasis =
    chipInLabel && party.cost_total_pence != null
      ? `${formatPence(party.cost_total_pence)} across ${attending} ${attending === 1 ? 'person' : 'people'}`
      : null

  // A hidden guest list never reaches the client payload (the recap's rule
  // too): other guests' rows keep their status and size, so the counts and the
  // optimistic RSVP still add up, but lose their name and real id.
  const boardRsvps = party.guest_list_visible
    ? data.rsvps
    : data.rsvps.map((r, i) => (r.mine ? r : { ...r, id: `hidden-${i}`, guest_name: '' }))

  return (
    <main className="shell--wide guest">
      {jsonLd}
      <ViewTracker slug={slug} />
      <GuestBoard
        slug={slug}
        initialName={initialName}
        items={data.items}
        rsvps={boardRsvps}
        myRsvp={data.myRsvp}
        reminderEmailStatus={data.reminderEmailStatus}
        myDietary={data.myDietary}
        dateVote={dateVote}
        rsvpLead={youSaidThisWorks(dateVote)}
        songs={data.songs}
        guestListVisible={party.guest_list_visible}
        paymentUrl={party.payment_url ?? null}
        chipInLabel={chipInLabel}
        chipInBasis={chipInBasis}
        shareUrl={guestUrl}
        templateKey={party.template_key}
        hostName={hostName}
        invite={invite}
        boardTop={boardTop}
        boardBottom={boardBottom}
      />
      {/* The phone's "make yours" bar is GuestBoard's: it waits for a reply. */}
      <Poller />
    </main>
  )
}
