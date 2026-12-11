'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { recordRecapView, recordRecapShare } from '@/actions/track'
import { CreateYourOwnCta } from './CreateYourOwnCta'
import { FeedbackLink } from './FeedbackLink'
import { PhotoGrid, PhotoUpload } from './PhotoWall'
import { ItemIcon } from './icons'
import { avatarStyle, initialOf } from './avatar'
import { nativeShare } from './ShareButtons'
import { useCopy } from './use-copy'
import { CopyStatus } from './CopyStatus'
import { recapCtaSurface } from '@/lib/pass-on-text'
import type { ItemView, RsvpView, SongView, PhotoView } from '@/lib/types'

interface Props {
  slug: string
  title: string
  when: string | null
  url: string
  // The card's cover (InviteMedia), built on the server so its markup and the
  // date maths stay out of this client bundle.
  media: ReactNode
  spotifyPlaylistUrl: string | null
  initialName: string
  attendees: RsvpView[] // status === 'yes'; empty when the host hid the guest list
  headcount: number // people who came, plus-ones included; shown even when names aren't
  items: ItemView[]
  songs: SongView[]
  photos: PhotoView[]
  // "Your turn next" (optional): the call to action's words while the host is
  // passing the party on (passOnCta), and the party that carries it on, if its host
  // agreed to be shown here. Server-formatted; never the next party's place.
  passOn?: { lead: string; ask: string } | null
  nextParty?: NextPartyLine | null
}

export interface NextPartyLine {
  heading: string // "Sam is hosting the next one"
  title: string
  when: string | null
  slug: string
}

// Post-party recap: who came, who brought what, the playlist, a photo wall, and a
// big "throw the next one" CTA. The host re-shares this into the same warm chat —
// the second viral broadcast to people who already experienced the product.
//
// Same two-column grid as the live page: the invitation card (now "that's a wrap"
// + the photo uploader) on the left with the espresso CTA under it, the board
// (photos, who came, thanks, playlist) on the right. Mobile stacks and keeps the
// sticky CTA, which the page renders outside this component.
//
// Most recaps start with no photos. Then the board leads with what did happen —
// faces, the thanks, the playlist — instead of an empty "No photos yet" card,
// and the uploader asks to be first. The empty card stays only when there is
// nothing else to show, so the board is never blank.
export function PartyRecap({
  slug,
  title,
  when,
  url,
  media,
  spotifyPlaylistUrl,
  initialName,
  attendees,
  headcount,
  items,
  songs,
  photos,
  passOn = null,
  nextParty = null,
}: Props) {
  const [name, setName] = useState(initialName)
  const { copied, failed, copy } = useCopy()

  // recap_viewed fires once on mount (best-effort; never blocks render).
  useEffect(() => {
    void recordRecapView(slug)
  }, [slug])

  const broughtItems = items.filter((it) => it.claims.length > 0)
  const noPhotos = photos.length === 0
  const somethingElse = attendees.length > 0 || broughtItems.length > 0 || songs.length > 0
  const broughtCount = new Set(items.flatMap((it) => it.claims.map((c) => c.guest_name))).size

  // The native sheet first; no sheet (or one that failed) falls back to copying.
  // Each channel is logged only when it really happened.
  const shareRecap = async () => {
    const text = `Recap from ${title} 🎉 ${url}`
    if (await nativeShare(url, () => void recordRecapShare(slug, 'share_sheet'), { title, text })) return
    if (await copy(url)) void recordRecapShare(slug, 'copy')
  }

  // One sentence; zero clauses are left out.
  const clauses: React.ReactNode[] = []
  if (headcount > 0)
    clauses.push(
      <strong key="came">
        {headcount} came
      </strong>,
    )
  if (broughtCount > 0) clauses.push(<span key="brought">{broughtCount} brought something</span>)
  if (songs.length > 0)
    clauses.push(
      <span key="songs">
        {songs.length} {songs.length === 1 ? 'song' : 'songs'} on the playlist
      </span>,
    )

  return (
    <div className="guest-grid recap">
      <div className="guest-grid__invite">
        <header className="invite rise">
          {media}
          <div className="invite__body">
            <h1 className="invite__title">{title}</h1>
            {/* "That's a wrap" opens the line rather than sitting above the title as a
                label (the live invitation dropped its "You're invited" the same way). */}
            <p className="recap__line">
              <span className="recap__wrap">That&rsquo;s a wrap.</span>
              {when || clauses.length > 0 ? ' ' : ''}
              {when}
              {when && clauses.length > 0 ? ' · ' : ''}
              {clauses.map((c, i) => (
                <span key={i}>
                  {i > 0 ? ', ' : ''}
                  {c}
                </span>
              ))}
              {clauses.length > 0 ? '.' : ''}
            </p>
          </div>
          <div className="invite__rsvp recap__add">
            <h2 className="card__title">{noPhotos ? 'Be the first to add a photo' : 'Add your photos'}</h2>
            {noPhotos && (
              <p className="hint recap__add-hint">Got any from the night? Everyone who was there will see them here.</p>
            )}
            <input
              className="input"
              placeholder="Your name (optional)"
              aria-label="Your name"
              value={name}
              maxLength={60}
              autoComplete="given-name"
              onChange={(e) => setName(e.target.value)}
            />
            <PhotoUpload slug={slug} name={name} />
          </div>
        </header>

        {nextParty && (
          <section className="card recap-nextparty rise rise-2" aria-labelledby="recap-nextparty-title">
            <h2 className="card__title" id="recap-nextparty-title">
              {nextParty.heading}
            </h2>
            <p className="recap-nextparty__what">
              <strong>{nextParty.title}</strong>
              {nextParty.when ? <span className="muted"> · {nextParty.when}</span> : null}
            </p>
            <Link className="btn btn-ghost btn-block" href={`/p/${nextParty.slug}`}>
              See the next party
            </Link>
          </section>
        )}
        <CreateYourOwnCta
          slug={slug}
          surface={recapCtaSurface(passOn)}
          variant="espresso"
          afterParty
          passOn={passOn}
        />
        <button className="btn btn-ghost btn-block recap__share" type="button" onClick={shareRecap}>
          {copied ? 'Link copied!' : 'Share recap'}
        </button>
        <CopyStatus copied={copied} failed={failed} failText={`Couldn’t copy — select the link and copy it: ${url}`} />
      </div>

      <div className="guest-grid__board recap__board">
        {(!noPhotos || !somethingElse) && <PhotoGrid slug={slug} photos={photos} />}

        {(attendees.length > 0 || broughtItems.length > 0) && (
          <div className="recap__pair">
            {attendees.length > 0 && (
              <section className="card">
                <h2 className="card__title">Who came</h2>
                <ul className="guestlist">
                  {attendees.map((r) => (
                    <li key={r.id} className="guestlist__item">
                      <span className="avatar guestlist__avatar" style={avatarStyle(r.guest_name)} aria-hidden>
                        {initialOf(r.guest_name)}
                      </span>
                      <span className="guestlist__name">{r.guest_name}</span>
                      {r.party_size > 1 && <span className="guestlist__plus">+{r.party_size - 1}</span>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {broughtItems.length > 0 && (
              <section className="card">
                <h2 className="card__title">Thanks for bringing</h2>
                <ul className="recap__items">
                  {broughtItems.map((it) => (
                    <li key={it.id}>
                      <span className="recap__item-icon" aria-hidden>
                        <ItemIcon name={it.name} icon={it.icon} />
                      </span>
                      <span className="recap__item-name">{it.name}</span>
                      <span className="recap__item-who">{it.claims.map((c) => c.guest_name).join(', ')}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {songs.length > 0 && (
          <section className="card">
            <div className="card__head">
              <h2 className="card__title">The playlist</h2>
              {spotifyPlaylistUrl && (
                <a className="link-btn" href={spotifyPlaylistUrl} target="_blank" rel="noreferrer">
                  Open on Spotify ↗
                </a>
              )}
            </div>
            <ul className="recap__songs">
              {songs.map((s) => (
                <li key={s.id}>
                  <span className="song-note" aria-hidden>♪</span>
                  {s.title}
                  {s.artist ? <span className="muted"> · {s.artist}</span> : null}
                </li>
              ))}
            </ul>
          </section>
        )}
        <FeedbackLink where="recap" />
      </div>
    </div>
  )
}
