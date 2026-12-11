'use client'

import { useId, useOptimistic, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { recordGuestShare } from '@/actions/track'
import type { DietaryKey } from '@/lib/dietary'
import type { DateVoteGuestView } from '@/lib/date-vote'
import { sumGoing } from '@/lib/attendance'
import { myClaimedItems } from '@/lib/claims-text'
import { hasContributed } from '@/lib/guest-contribution'
import { avatarStyle, initialOf } from './avatar'
import { BringList, applyItemsOpt } from './BringList'
import { Playlist, applySongsOpt } from './Playlist'
import { RsvpWidget, applyRsvpOpt } from './RsvpWidget'
import { ClearMyDates, DateVote } from './DateVote'
import { CreateYourOwnCta } from './CreateYourOwnCta'
import { ShareButtons, nativeShare } from './ShareButtons'
import { tabIndexForKey } from './tab-keys'
import { useDismiss } from './use-dismiss'
import { MOBILE_QUERY, useMediaQuery } from './use-media-query'
import type {
  EmailStatus,
  ItemView,
  RsvpView,
  SongView,
  TemplateKey,
} from '@/lib/types'

type Tab = 'list' | 'songs' | 'who'

// Who's coming shows this many faces before "Show everyone".
const WHO_PREVIEW = 12

const CHIP_IN_TITLE =
  'Only a suggestion. YourParties never handles the money: this link goes straight to the host\u2019s own payment page.'

interface Props {
  slug: string
  initialName: string
  items: ItemView[]
  rsvps: RsvpView[]
  myRsvp: RsvpView | null
  reminderEmailStatus: EmailStatus
  // The viewer's own food needs (never anyone else's).
  myDietary?: DietaryKey[]
  // "Find the date": the vote on a party that offered dates (null otherwise). While
  // the party has no date it takes the reply buttons' place.
  dateVote?: DateVoteGuestView | null
  // Above the reply buttons: "You said this works. Are you in?" for a guest who
  // ticked the date the host picked.
  rsvpLead?: string | null
  songs: SongView[]
  guestListVisible: boolean
  paymentUrl: string | null
  // Chip-in amount already formatted server-side ("£21.90"); null = no amount.
  chipInLabel: string | null
  // How that amount was worked out ("£87.60 across 4 people"); null with no amount.
  chipInBasis: string | null
  shareUrl: string
  templateKey: TemplateKey | null
  // First word of the title ("Sam's 30th" → "Sam") until a host-name field exists.
  hostName: string | null
  // Server-rendered cover + body of the invitation card. The RSVP region is
  // appended below it inside the same card.
  invite: ReactNode
  // Host updates, rendered above the board.
  boardTop?: ReactNode
  // The report link, rendered below the board (peak card sits between).
  boardBottom?: ReactNode
}

// Owns the shared "your name" state and wraps BOTH columns of the guest page:
// the invitation card (with the RSVP region inside it) on the left, the tabbed
// board on the right. One component because the name gates actions in both
// columns and the RSVP summary needs the board's claims — a seam here would
// mean prop-drilling through the server.
export function GuestBoard({
  slug,
  initialName,
  items,
  rsvps,
  myRsvp,
  reminderEmailStatus,
  myDietary,
  dateVote = null,
  rsvpLead = null,
  songs,
  guestListVisible,
  paymentUrl,
  chipInLabel,
  chipInBasis,
  shareUrl,
  templateKey,
  hostName,
  invite,
  boardTop,
  boardBottom,
}: Props) {
  const [name, setName] = useState(initialName)
  // A claim tapped with no name sends the guest up to the name field instead of
  // doing nothing (the claim button is never disabled for a missing name).
  const nameInputId = useId()
  const [nameAsk, setNameAsk] = useState(0)
  const goToName = () => {
    setNameAsk((n) => n + 1)
    // An instant jump, not a smooth scroll: the name error's own reveal
    // (useRevealOnShow, an instant nearest-edge scroll after it mounts) would cut
    // a smooth scroll short and leave the field above the screen. Centred first,
    // the error lands in view and the reveal has nothing to do.
    const field = document.getElementById(nameInputId)
    if (!field) return
    field.scrollIntoView({ block: 'center' })
    field.focus({ preventScroll: true })
  }
  const [peak, setPeak] = useState(false)
  const [tab, setTab] = useState<Tab>('list')
  const [openShare, setOpenShare] = useState(false)
  const [showAllWho, setShowAllWho] = useState(false)
  const shareWrapRef = useRef<HTMLDivElement>(null)
  const shareBtnRef = useRef<HTMLButtonElement>(null)

  // Optimistic copies of the three live lists, so the tab counts and the RSVP
  // summary move the moment a guest acts; the revalidated server data lands
  // right after and takes over (useOptimistic reverts to it).
  const [optItems, addItemOpt] = useOptimistic(items, applyItemsOpt)
  const [optSongs, addSongOpt] = useOptimistic(songs, applySongsOpt)
  const [optRsvps, addRsvpOpt] = useOptimistic(rsvps, applyRsvpOpt)

  // The guest's own reply as last tapped (optimistic), for the RSVP card.
  const myOptRsvp = optRsvps.find((r) => r.mine) ?? myRsvp
  const going = optRsvps.filter((r) => r.status === 'yes')
  const goingCount = sumGoing(going)
  const maybes = optRsvps.filter((r) => r.status === 'maybe').length
  const myClaims = myClaimedItems(optItems)
  const whoVisible = guestListVisible && going.length > 0

  const tabs: { key: Tab; label: string }[] = [
    { key: 'list', label: 'Bring list' },
    { key: 'songs', label: `Playlist · ${optSongs.length}` },
    ...(whoVisible ? [{ key: 'who' as Tab, label: `Who's coming · ${goingCount}` }] : []),
  ]
  // The Who's-coming tab disappears if the last "yes" changes their reply.
  const activeTab: Tab = tab === 'who' && !whoVisible ? 'list' : tab

  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({})
  const goTo = (t: Tab) => {
    setTab(t)
    tabRefs.current[t]?.focus()
  }
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const next = tabIndexForKey(e.key, tabs.findIndex((t) => t.key === activeTab), tabs.length)
    if (next < 0) return
    e.preventDefault()
    goTo(tabs[next].key)
  }

  // The peak-intent conversion card: at most once per browser session, only
  // once the guest has done something, below the board so it can't cover a field.
  // Desktop only (mobile has the sticky CTA), so a phone mustn't spend the
  // once-per-session flag on a card it never shows.
  const isMobile = useMediaQuery(MOBILE_QUERY)
  const showPeakOnce = () => {
    if (isMobile) return
    const key = `yp_peak_${slug}`
    try {
      if (sessionStorage.getItem(key)) return
      sessionStorage.setItem(key, '1')
    } catch {
      /* private mode etc. — show it this once */
    }
    setPeak(true)
  }
  // Earn the ask: the phone's sticky "make yours" bar waits until the guest has
  // done something (a reply, a claim, a song or a date vote — `hasContributed`
  // is the one copy of that rule); a returning guest who already has sees it at
  // once. It slides in only when the contribution happens on this visit, never on
  // a page load. The computer's card is offered from the same four actions'
  // success callbacks (`onDone`, which fire only after the server accepted the
  // change), so both surfaces cover the same set.
  const hasContributedNow = hasContributed({
    rsvps: optRsvps,
    items: optItems,
    songs: optSongs,
    dateVote,
  })
  const [contributedOnLoad] = useState(() => hasContributed({ rsvps, items, songs, dateVote }))

  // Share popover: Esc, an outside click and focus leaving it close it. Only Esc
  // hands focus back to "Forward the invite" (it may have been inside the
  // popover, which then unmounts); the others have already put focus elsewhere.
  // Phones go straight to the native share sheet instead — no popover at all.
  useDismiss(
    openShare,
    shareWrapRef,
    (reason) => {
      setOpenShare(false)
      if (reason === 'escape') shareBtnRef.current?.focus()
    },
    { escape: true },
  )

  const forward = async () => {
    const shared = await nativeShare(shareUrl, () => void recordGuestShare(slug, 'share_sheet'))
    if (!shared) setOpenShare((v) => !v)
  }

  return (
    <div className="guest-grid">
      <div className="guest-grid__invite">
        <header className="invite rise">
          {invite}
          <div className="invite__rsvp">
            {/* Hiding the guest list hides names, never the headcount. With the
                list visible the Who's-coming tab carries the count instead. */}
            {!guestListVisible && goingCount > 0 && (
              <p className="hint invite__headcount">
                {goingCount} {goingCount === 1 ? 'person' : 'people'} going
              </p>
            )}
            {/* The reply buttons wait until the party has a date; the bring list
                and the playlist work as normal meanwhile. */}
            {dateVote && dateVote.state !== 'picked' ? (
              <DateVote
                slug={slug}
                vote={dateVote}
                name={name}
                onNameChange={setName}
                onDone={showPeakOnce}
                nameInputId={nameInputId}
                nameAsk={nameAsk}
              />
            ) : (
              <RsvpWidget
                lead={rsvpLead}
                slug={slug}
                myRsvp={myOptRsvp}
                reminderEmailStatus={reminderEmailStatus}
                myDietary={myDietary}
                name={name}
                onNameChange={setName}
                onDone={showPeakOnce}
                onOptimistic={addRsvpOpt}
                myClaims={myClaims}
                goingCount={goingCount}
                showGoingCount={guestListVisible}
                dayOne={rsvps.length === 0}
                nameInputId={nameInputId}
                nameAsk={nameAsk}
              />
            )}
            {/* The dates a guest ticked stay on the vote after the pick; they can
                still take their name off them. */}
            {dateVote?.state === 'picked' && (
              <ClearMyDates slug={slug} vote={dateVote} />
            )}
          </div>
        </header>
        <div className="invite-actions">
          <div className="invite-actions__share" ref={shareWrapRef}>
            <button
              ref={shareBtnRef}
              type="button"
              className="btn btn-ghost"
              aria-expanded={openShare}
              onClick={forward}
            >
              Forward the invite
            </button>
            {openShare && (
              <div className="share-pop">
                <ShareButtons url={shareUrl} share={{ mode: 'guest', slug }} />
              </div>
            )}
          </div>
          {paymentUrl && (
            <a
              className="btn btn-ghost"
              href={paymentUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={CHIP_IN_TITLE}
            >
              Chip in{chipInLabel ? ` · ${chipInLabel}` : ''}
            </a>
          )}
        </div>
        {paymentUrl && (
          <p className="hint invite-actions__hint">
            Chipping in is optional{chipInBasis ? ` (${chipInBasis})` : ''} — the link goes to the
            host&rsquo;s own payment page.
          </p>
        )}
      </div>

      <div className="guest-grid__board">
        {boardTop}
        <section className="board rise rise-2" aria-label="Party board">
          <div className="board__tabs" role="tablist" aria-label="Party board">
            {tabs.map((t) => (
              <button
                key={t.key}
                ref={(el) => {
                  tabRefs.current[t.key] = el
                }}
                id={`guest-tab-${t.key}`}
                type="button"
                role="tab"
                aria-selected={activeTab === t.key}
                aria-controls={`guest-panel-${t.key}`}
                tabIndex={activeTab === t.key ? 0 : -1}
                className={`host-tabs__tab${activeTab === t.key ? ' host-tabs__tab--on' : ''}`}
                onClick={() => setTab(t.key)}
                onKeyDown={onTabKey}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div
            id="guest-panel-list"
            role="tabpanel"
            aria-labelledby="guest-tab-list"
            className="board__panel board__panel--list"
            hidden={activeTab !== 'list'}
          >
            <BringList
              slug={slug}
              items={optItems}
              addOpt={addItemOpt}
              name={name}
              onDone={showPeakOnce}
              templateKey={templateKey}
              hostName={hostName}
              onNeedName={goToName}
            />
          </div>
          <div
            id="guest-panel-songs"
            role="tabpanel"
            aria-labelledby="guest-tab-songs"
            className="board__panel board__panel--songs"
            hidden={activeTab !== 'songs'}
          >
            <Playlist
              slug={slug}
              songs={optSongs}
              addOpt={addSongOpt}
              name={name}
              onDone={showPeakOnce}
            />
          </div>
          {whoVisible && (
            <div
              id="guest-panel-who"
              role="tabpanel"
              aria-labelledby="guest-tab-who"
              className="board__panel board__panel--who"
              hidden={activeTab !== 'who'}
              // Nothing inside is focusable, so the panel itself takes the Tab stop
              // after the tab list (the ARIA tabs pattern).
              tabIndex={0}
            >
              <ul className="guestlist">
                {(showAllWho ? going : going.slice(0, WHO_PREVIEW)).map((r) => (
                  <li key={r.id} className="guestlist__item">
                    <span
                      className="avatar guestlist__avatar"
                      style={avatarStyle(r.guest_name)}
                      aria-hidden
                    >
                      {initialOf(r.guest_name)}
                    </span>
                    <span className="guestlist__name">{r.guest_name}</span>
                    {r.party_size > 1 && <span className="guestlist__plus">+{r.party_size - 1}</span>}
                  </li>
                ))}
              </ul>
              {/* One toggle that stays put (Show everyone ⇄ Show fewer), so focus never
                  has to move when the list grows or shrinks. */}
              {going.length > WHO_PREVIEW && (
                <button
                  type="button"
                  className="link-btn guestlist__more"
                  aria-expanded={showAllWho}
                  onClick={() => setShowAllWho((v) => !v)}
                >
                  {showAllWho ? 'Show fewer' : `Show everyone (${going.length - WHO_PREVIEW} more)`}
                </button>
              )}
              <p className="hint">
                {goingCount} going
                {maybes > 0 ? ` · ${maybes} ${maybes === 1 ? 'maybe' : 'maybes'}` : ''}
              </p>
            </div>
          )}
        </section>
        {peak && (
          <CreateYourOwnCta
            slug={slug}
            surface="peak_intent"
            variant="card"
            onDismiss={() => setPeak(false)}
          />
        )}
        {boardBottom}
      </div>
      {hasContributedNow && (
        <div className={`sticky-cta--mobile${contributedOnLoad ? '' : ' sticky-cta--arrive'}`}>
          <CreateYourOwnCta slug={slug} surface="sticky" variant="sticky" />
        </div>
      )}
    </div>
  )
}
