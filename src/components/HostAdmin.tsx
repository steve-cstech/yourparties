'use client'

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import Link from 'next/link'
import { QrPoster } from './QrPoster'
import { FeedbackLink } from './FeedbackLink'
import { ShareButtons } from './ShareButtons'
import { CountUp } from './CountUp'
import { InstallPrompt } from './InstallPrompt'
import { Toast, type ToastMsg } from './Toast'
import { useUndoableRemovals } from './use-undoable'
import { IconChevron, IconGear, IconList, IconPeople, IconTarget } from './icons'
import { IconPicker } from './IconPicker'
import { avatarStyle, initialOf } from './avatar'
import { tabIndexForKey } from './tab-keys'
import { useDismiss } from './use-dismiss'
import { useCopy } from './use-copy'
import { CopyStatus } from './CopyStatus'
import { MOBILE_QUERY, useMediaQuery } from './use-media-query'
import { guessItemIcon, ITEM_ICON_LABELS, type ItemIconKey } from '@/lib/item-icons'
import {
  ensureHostCookie,
  hostEditDetails,
  hostAddItem,
  hostSetItemIcon,
  hostSetItemQty,
  hostApplyEnough,
  hostKeepAsIs,
  hostAddFoodItem,
  hostRemoveItem,
  hostSetPayment,
  hostSetGuestList,
  hostSetRemindNextYear,
  hostSetPassOn,
  hostSetShowOnPrevious,
  hostHideNextParty,
  hostAddDateOption,
  hostRemoveDateOption,
  hostPickDate,
  hostReopenDateVote,
  postAnnouncement,
  deleteAnnouncement,
  hostSetCover,
  hostRemoveCover,
  hostDeleteClaim,
  hostReassignClaim,
  hostDeleteSong,
  hostDeleteRsvp,
  hostDeletePhoto,
  hostRemoveGuest,
  hostDeleteParty,
} from '@/actions/host'
import { recordShare } from '@/actions/track'
import { beginSpotifyExport, clearSpotifyResult } from '@/actions/spotify'
import { OFFLINE, orOffline } from '@/lib/offline'
import { sumGoing } from '@/lib/attendance'
import { formatPence, suggestedPerPersonPence } from '@/lib/money'
import { ANNOUNCEMENT_MAX_CHARS } from '@/lib/limits'
import { shrinkForUpload } from '@/lib/shrink-image'
import { photoActionLabel } from '@/lib/field-a11y'
import { coverImgProps, photoImgProps } from '@/lib/image-variants'
import { nearestIn, useFocusKeeper } from './use-focus-keeper'
import { TimeZoneField } from './TimeZoneField'
import { zoneLabel } from '@/lib/datetime'
import { enoughView } from '@/lib/enough-view'
import { foodNeedsView } from '@/lib/food-needs'
import type { DietaryKey } from '@/lib/dietary'
import { nextPartyHeading, passOnShareMessage } from '@/lib/pass-on-text'
import { DATE_TBD, ITS_ON_SUBJECT, itsOnMessage, votesLabel } from '@/lib/date-vote-text'
import type { HostDateVoteView } from '@/lib/date-vote'
import type {
  HostItemView,
  HostRsvpView,
  HostSongView,
  ItemView,
  HostPhotoView,
  RsvpStatus,
  ActionResult,
  SpotifyResultView,
  AnnouncementAdminView,
  HostPartyDetails,
  RemindNextYearView,
  PassOnHostView,
  NextPartyView,
  ContinuesView,
} from '@/lib/types'

// Nothing in flight: the resting value of the dashboard's busy set.
const NO_BUSY: ReadonlySet<string> = new Set()

interface Props {
  slug: string
  hostToken: string
  guestUrl: string
  // Where the rail's back link goes: the guest page on the link route, My parties
  // on the session route (the server page decides — see HostDashboard).
  backHref: string
  backLabel: string
  details: HostPartyDetails
  // Party time, formatted server-side (see src/lib/datetime.ts). Formatting here on
  // the client would hydration-mismatch, since locale/timezone resolve per runtime.
  whenLabel: string | null
  // "tomorrow" / "in 9 days" — also server-formatted; null until the party has a date.
  whenRelative?: string | null
  // Pre-formatted "YYYY-MM-DDTHH:mm" value for the datetime-local edit input.
  startsAtInput: string
  // The zone that value and every label here are in (Europe/London when none was set).
  timeZone: string
  items: HostItemView[]
  rsvps: HostRsvpView[]
  songs: HostSongView[]
  photos: HostPhotoView[]
  // Announcements with their timestamps already formatted server-side (same reason
  // as whenLabel above) — the client never re-derives a date.
  announcements: AnnouncementAdminView[]
  spotifyEnabled: boolean
  spotifyPlaylistUrl: string | null
  spotifySyncedLabel: string | null
  spotifyResult: SpotifyResultView | null
  // Server-rendered "save this party to your email" form (inline variant; Settings → Privacy).
  accountCard?: ReactNode
  // The party has happened: Overview leads with "Host this again".
  isOver: boolean
  // "Remind me next year" (see RemindNextYearView).
  remindNextYear: RemindNextYearView
  // "Your turn next" (all optional): this party's pass-on switch, the next party its
  // page links to, and, on a party picked up from another, that party.
  passOn?: PassOnHostView
  nextParty?: NextPartyView | null
  continues?: ContinuesView | null
  // "Find the date": the offered dates with every voter, and what the host can do
  // next. Null/absent for a party that never offered dates.
  dateVote?: HostDateVoteView | null
}

const STATUS_LABEL: Record<RsvpStatus, string> = { yes: 'Going', maybe: 'Maybe', no: "Can't" }
const STATUSES: RsvpStatus[] = ['yes', 'maybe', 'no']

type Tab = 'overview' | 'guests' | 'list' | 'settings'
const TABS: { key: Tab; label: string; icon: ReactNode }[] = [
  { key: 'overview', label: 'Overview', icon: <IconTarget /> },
  { key: 'guests', label: 'Guests', icon: <IconPeople /> },
  { key: 'list', label: 'Bring-list', icon: <IconList /> },
  { key: 'settings', label: 'Settings', icon: <IconGear /> },
]

type GuestFilter = 'all' | RsvpStatus
const FILTERS: { key: GuestFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'yes', label: 'Going' },
  { key: 'maybe', label: 'Maybe' },
  { key: 'no', label: "Can't" },
]

interface Guest {
  // The guestKey (one guest, one party), or a name key for a song with no guest.
  key: string
  name: string
  rsvpId: string | null
  status: RsvpStatus | null
  partySize: number
  // Every claim this guest holds, with the item it's on — the "···" menu acts on these.
  claims: { id: string; item: string; qty: number }[]
  songs: number
  // What "Remove from party" sends: the RSVP id, else the first claim, else the first
  // song. Null for a name-keyed group (host-added songs): there is no guest to remove.
  removeId: { field: RemoveGuestField; id: string } | null
}

// The row id fields hostRemoveGuest accepts (exactly one per call).
type RemoveGuestField = 'rsvp_id' | 'claim_id' | 'song_id' | 'photo_id'
const removeGuestConfirm = (name: string) =>
  `Remove ${name}? Their RSVP, what they're bringing, their songs and photos will be deleted, and they won't be able to add anything else to this party.`

// Settings sections: cards on desktop, accordion rows on mobile (one tree, two
// chromes). Module-level so re-renders of HostAdmin don't remount the forms inside.
function SettingSection({
  id,
  title,
  mobile,
  open,
  onToggle,
  children,
}: {
  id: string
  title: string
  mobile: boolean
  open: boolean
  onToggle: (id: string) => void
  children: ReactNode
}) {
  if (!mobile) {
    return (
      <section className="card" id={`setting-${id}`}>
        <h2 className="card__title">{title}</h2>
        {children}
      </section>
    )
  }
  return (
    <div className={`setrow${open ? ' setrow--open' : ''}`}>
      <div className="setrow__head">
        <button
          type="button"
          className="setrow__toggle"
          aria-expanded={open}
          aria-controls={`setting-${id}`}
          onClick={() => onToggle(id)}
        >
          <span>{title}</span>
          <IconChevron className="setrow__chev" aria-hidden />
        </button>
      </div>
      <div id={`setting-${id}`} className="setrow__body" hidden={!open}>
        {children}
      </div>
    </div>
  )
}

const NUDGE_TEXT = 'Still deciding? Let us know either way by Friday.'

// "Sam, Priya and 3 more" — up to two names, then a count.
// A guest row's "···" actions. A button and a list, not a <details>: it closes
// on an outside tap, on focus leaving it (Tab past the last item), on Escape and
// when an action is chosen, hands focus back to its button (Escape or a choice —
// not an outside tap or a focus move, which have already put the host somewhere
// else), and scrolls itself clear of the mobile tab bar.
interface RowMenuItem {
  text: string
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
}
// The top of whatever covers the bottom of the screen: the mobile tab bar, or a
// toast (the toast sits above the tab bar, so it wins when both are up).
function coveredFrom(): number {
  let top = window.innerHeight
  for (const el of document.querySelectorAll<HTMLElement>('.host-tabbar, .toast[data-state="shown"]')) {
    const r = el.getBoundingClientRect()
    if (r.height > 0 && r.top < top) top = r.top
  }
  return top
}

function RowMenu({ label, items }: { label: string; items: RowMenuItem[] }) {
  const [open, setOpen] = useState(false)
  // Opens upwards when there's no room below it (see coveredFrom).
  const [up, setUp] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  useDismiss(open, wrapRef, () => setOpen(false))
  // Scroll it into view (its scroll-margin clears the tab bar); if the page
  // can't scroll far enough, or a toast is in the way, open it upwards. Measured
  // before paint, and from offsetHeight: the entrance animation scales the box.
  useLayoutEffect(() => {
    if (!open) {
      setUp(false)
      return
    }
    const list = listRef.current
    if (!list) return
    list.scrollIntoView({ block: 'nearest' })
    if (list.getBoundingClientRect().top + list.offsetHeight > coveredFrom() - 8) setUp(true)
  }, [open])
  const closeToButton = () => {
    setOpen(false)
    btnRef.current?.focus()
  }
  return (
    <div
      className="menu"
      ref={wrapRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault()
          closeToButton()
        }
      }}
    >
      <button
        ref={btnRef}
        type="button"
        className="menu__btn"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
      >
        ···
      </button>
      {open && (
        <div className={`menu__list${up ? ' menu__list--up' : ''}`} id={listId} ref={listRef}>
          {/* Keyed by position: a guest with two legacy claims on one item has two
              identically labelled rows. */}
          {items.map((it, i) => (
            <button
              key={i}
              type="button"
              className={`menu__item${it.danger ? ' menu__item--danger' : ''}`}
              disabled={it.disabled}
              onClick={() => {
                closeToButton()
                it.onSelect()
              }}
            >
              {it.text}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function nameList(names: string[]): string {
  if (names.length <= 2) return names.join(' and ')
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`
}

// Lenient pounds → pence for the live "guests see about £x each" preview only; the
// action re-parses the submitted value strictly (parsePoundsToPence).
function previewPence(text: string): number | null {
  const n = Number(text.replace(/[£,\s]/g, ''))
  if (!text.trim() || !Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100)
}

export function HostAdmin({
  slug,
  hostToken,
  guestUrl,
  backHref,
  backLabel,
  details,
  whenLabel,
  whenRelative,
  startsAtInput,
  timeZone,
  items: itemsProp,
  rsvps: rsvpsProp,
  songs,
  photos,
  announcements,
  spotifyEnabled,
  spotifyPlaylistUrl,
  spotifySyncedLabel,
  spotifyResult,
  accountCard,
  isOver,
  remindNextYear,
  passOn,
  nextParty = null,
  continues = null,
  dateVote = null,
}: Props) {
  const [, start] = useTransition()
  // What is in flight, by control. Each write marks its key as the first step of
  // its transition; useOptimistic drops the mark only when the write AND the
  // revalidated page have landed, so a control never re-enables over stale
  // props. Keys are coarse on purpose: everything in one guest's menu shares
  // one, set/remove cover share one, and so on, so two writes to the same rows
  // can't race. Deleting the party and leaving for Spotify block everything.
  const [busy, markBusy] = useOptimistic(NO_BUSY, (s: ReadonlySet<string>, key: string) => new Set(s).add(key))
  const locked = busy.has('party') || busy.has('spotify')
  const isBusy = (key: string) => locked || busy.has(key)
  const [msg, setMsg] = useState<ToastMsg | null>(null)
  // The zone shown beside the date in Party details. It is posted only once the host
  // changes it; the typed time then stays and the real moment moves ("8pm in Barcelona").
  const [zone, setZone] = useState(timeZone)
  const [deviceZone, setDeviceZone] = useState<string | null>(null)
  useEffect(() => {
    try {
      setDeviceZone(Intl.DateTimeFormat().resolvedOptions().timeZone || null)
    } catch {
      setDeviceZone(null)
    }
  }, [])
  // The saved zone changed under us (a save landed): follow it.
  useEffect(() => setZone(timeZone), [timeZone])
  const [err, setErr] = useState<string | null>(null)
  const { copied, failed: copyFailed, copy: copyText } = useCopy()
  const [confirmText, setConfirmText] = useState('')
  const [showDelete, setShowDelete] = useState(false)
  // Bring-list icons. The add row's name is controlled so the guessed icon can
  // follow it keystroke by keystroke; per-row picks are held here so the picker
  // feels instant, and dropped again if the write fails.
  const [newName, setNewName] = useState('')
  const [newIcon, setNewIcon] = useState<ItemIconKey | null>(null)
  const [iconOverrides, setIconOverrides] = useState<Record<string, ItemIconKey>>({})
  // The bring-list row whose amount is being edited inline, if any.
  const [editingQty, setEditingQty] = useState<string | null>(null)
  // Returning from the Spotify OAuth round-trip lands on the tab that shows its result.
  const [tab, setTab] = useState<Tab>(spotifyResult ? 'guests' : 'overview')
  // Both chromes (rail + mobile tab bar) are always in the DOM — CSS picks one — so
  // each keeps its own refs and goTo focuses the visible set.
  const noRefs = (): Record<Tab, HTMLButtonElement | null> => ({ overview: null, guests: null, list: null, settings: null })
  const railRefs = useRef(noRefs())
  const barRefs = useRef(noRefs())
  const [guestFilter, setGuestFilter] = useState<GuestFilter>('all')
  // Composer state is controlled so "Nudge them" can prefill it.
  const [composer, setComposer] = useState('')
  const composerRef = useRef<HTMLInputElement | null>(null)
  // Chipping-in inputs are controlled for the live per-person preview.
  const [costText, setCostText] = useState(
    details.cost_total_pence != null ? (details.cost_total_pence / 100).toFixed(2) : '',
  )
  const paymentHintId = useId()
  const coverFormRef = useRef<HTMLFormElement | null>(null)
  // Mobile: which Settings row is open (accordion), and the rail becomes a tab bar.
  const mobile = useMediaQuery(MOBILE_QUERY)
  const [openSetting, setOpenSetting] = useState<string | null>(null)
  const toggleSetting = (id: string) => setOpenSetting((cur) => (cur === id ? null : id))

  // Re-drop the httpOnly host cookie on return visits via the host link.
  useEffect(() => {
    void ensureHostCookie(slug, hostToken)
  }, [slug, hostToken])

  // The Spotify result banner is one-time: clear the flash cookie once shown so a
  // refresh doesn't replay it (render can't clear cookies — an action can).
  useEffect(() => {
    if (spotifyResult) void clearSpotifyResult()
  }, [spotifyResult])

  // Quick removals (an RSVP, a claim, a bring-list item) hide their rows at once
  // and are only sent once the Undo toast has gone (use-undoable.ts). Everything
  // below reads these filtered lists, so a hidden row is gone from the stats, the
  // roster and the still-needed list too — and stays gone when revalidated props
  // arrive from some other write before the delete is sent.
  const removals = useUndoableRemovals({ msg, setMsg, setError: setErr })
  const { hidden } = removals
  const rsvps = useMemo(() => rsvpsProp.filter((r) => !hidden.has(`rsvp:${r.id}`)), [rsvpsProp, hidden])
  const items = useMemo(
    () =>
      itemsProp
        .filter((it) => !hidden.has(`item:${it.id}`))
        .map((it) => {
          const gone = it.claims.filter((c) => hidden.has(`claim:${c.id}`))
          if (gone.length === 0) return it
          return {
            ...it,
            claims: it.claims.filter((c) => !hidden.has(`claim:${c.id}`)),
            remaining: it.remaining + gone.reduce((sum, c) => sum + c.qty, 0),
          }
        }),
    [itemsProp, hidden],
  )

  // "Have we got enough?": worked out here from the same filtered rows as the going
  // tile, so an RSVP, claim or item waiting on its Undo is already left out — the
  // card shows what "Update list" will apply once those removals are flushed (the
  // server works it out again from its own rows, with the same pure helper).
  const enough = useMemo(() => enoughView(items, rsvps, details.headcount_est), [items, rsvps, details.headcount_est])
  const enoughChanges = enough?.changes ?? []
  // Food needs guests ticked (host-only: only the host's rows carry them), from the
  // same filtered rows, so a reply waiting on its Undo no longer counts.
  const foodNeeds = useMemo(() => foodNeedsView(rsvps, items), [rsvps, items])

  // --- derived stats (all from props) ---
  const going = sumGoing(rsvps)
  const maybe = rsvps.filter((r) => r.status === 'maybe').length
  const cant = rsvps.filter((r) => r.status === 'no').length
  const needed = items.filter((i) => i.remaining > 0)
  const stillNeeded = needed.length
  const byStatus = (s: RsvpStatus) => rsvps.filter((r) => r.status === s)

  // --- per-guest roster: group rsvps, claims and songs by guestKey (two guests
  // called Sam stay two rows); a song with no guest token falls back to its name.
  // The row's name is the RSVP's, else the first claim's or song's.
  const guests = useMemo<Guest[]>(() => {
    const map = new Map<string, Guest>()
    const firstSong = new Map<string, string>() // guest key → their first song's id
    const get = (key: string, name: string) => {
      let g = map.get(key)
      if (!g) {
        g = { key, name, rsvpId: null, status: null, partySize: 1, claims: [], songs: 0, removeId: null }
        map.set(key, g)
      }
      return g
    }
    for (const r of rsvps) {
      const g = get(r.guestKey, r.guest_name)
      g.name = r.guest_name
      g.rsvpId = r.id
      g.status = r.status
      g.partySize = r.party_size
    }
    for (const it of items) {
      for (const c of it.claims) get(c.guestKey, c.guest_name).claims.push({ id: c.id, item: it.name, qty: c.qty })
    }
    for (const s of songs) {
      if (s.added_by_name) {
        const g = get(s.guestKey ?? `name:${s.added_by_name}`, s.added_by_name)
        g.songs += 1
        if (s.guestKey && !firstSong.has(s.guestKey)) firstSong.set(s.guestKey, s.id)
      }
    }
    for (const g of map.values()) {
      const songId = firstSong.get(g.key)
      g.removeId = g.rsvpId
        ? { field: 'rsvp_id', id: g.rsvpId }
        : g.claims[0]
          ? { field: 'claim_id', id: g.claims[0].id }
          : songId
            ? { field: 'song_id', id: songId }
            : null
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [rsvps, items, songs])

  const shownGuests = guestFilter === 'all' ? guests : guests.filter((g) => g.status === guestFilter)

  const base = () => {
    const fd = new FormData()
    fd.set('slug', slug)
    fd.set('host_token', hostToken)
    return fd
  }

  // Feedback goes to the toast: a status line or an error (never the same style).
  // Every action starts with begin(): it clears the last feedback and takes a
  // ticket. Its status message is dropped if a removal the host started AFTER
  // it is still waiting on its Undo — a slow upload finishing must not knock
  // that Undo off the screen (which would send the delete). Errors have their
  // own slot and never displace an Undo.
  const begin = () => {
    setMsg(null)
    setErr(null)
    return removals.ticket()
  }
  const say = (text: string, ticket: number) => {
    if (!removals.isStale(ticket)) setMsg({ text })
  }
  const fail = (text: string) => setErr(text)
  const report = (res: ActionResult, okMsg: string, ticket: number) =>
    res.ok ? say(res.notice ?? okMsg, ticket) : fail(res.error)
  // A dropped connection makes an action throw rather than return an error;
  // without the catch (OFFLINE, orOffline from offline.ts) it would reach the
  // error boundary and blank the dashboard.

  // `optimistic` runs inside the transition, so its useOptimistic value shows at
  // once and falls back to the server's by itself if the write fails.
  const run = (
    key: string,
    fd: FormData,
    action: (fd: FormData) => Promise<ActionResult>,
    okMsg = 'Saved ✓',
    optimistic?: () => void,
  ) => {
    const t = begin()
    start(async () => {
      markBusy(key)
      optimistic?.()
      try {
        report(await action(fd), okMsg, t)
      } catch {
        fail(OFFLINE)
      }
    })
  }

  const onSubmit =
    (key: string, action: (fd: FormData) => Promise<ActionResult>, okMsg: string) =>
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault()
      const form = e.currentTarget
      const fd = new FormData(form)
      fd.set('slug', slug)
      fd.set('host_token', hostToken)
      const t = begin()
      start(async () => {
        markBusy(key)
        try {
          report(await action(fd), okMsg, t)
        } catch {
          fail(OFFLINE)
        }
      })
    }

  // Guest-list visibility is a one-tap toggle, not a form: it posts the value it is
  // switching TO (explicit 'true'/'false') so an unposted checkbox can never be read
  // as "off". The switch moves on the tap (optimistic) and stays live, so a quick
  // second tap posts the opposite of what the host now sees, and the posts run in
  // order: the last one wins on the server as it does on screen.
  const [guestListOn, setGuestListOn] = useOptimistic(details.guest_list_visible)
  const toggleGuestList = () => {
    const next = !guestListOn
    const fd = base()
    fd.set('guest_list_visible', String(next))
    run('guestList', fd, hostSetGuestList, next ? 'Guest list shown ✓' : 'Guest list hidden ✓', () =>
      setGuestListOn(next),
    )
  }

  // Same one-tap, optimistic shape as the guest-list switch.
  const [remindOn, setRemindOn] = useOptimistic(!!remindNextYear?.canSet && remindNextYear.on)
  const toggleRemind = () => {
    const next = !remindOn
    const fd = base()
    fd.set('remind_next_year', String(next))
    run('remind', fd, hostSetRemindNextYear, next ? 'We’ll email you 11 months after the party ✓' : 'Reminder off ✓', () =>
      setRemindOn(next),
    )
  }

  // "Your turn next", on the old party. Passing it on is optimistic like the switches;
  // its button swaps for the share message (and back), so focus moves to whichever
  // toggle is in the card now, or the card's heading. Removing the next party's link
  // is for good and also switches passing it on off (the server's notice says so),
  // so it asks first. One busy key: both write this party's pass-on state.
  const [passOnOn, setPassOnOn] = useOptimistic(!!passOn?.on)
  const passOnFocus = useFocusKeeper()
  const passOnHeading = useRef<HTMLHeadingElement>(null)
  const passOnToggle = () => document.querySelector<HTMLElement>('.passon [data-passon-toggle]')
  const togglePassOn = (origin: HTMLElement, next: boolean) => {
    if (isBusy('passOn')) return // aria-disabled, not disabled: the button keeps focus
    passOnFocus.keep(origin, passOnToggle, () => passOnHeading.current)
    const fd = base()
    fd.set('pass_on', String(next))
    const t = begin()
    start(async () => {
      markBusy('passOn')
      setPassOnOn(next)
      const res = await orOffline(hostSetPassOn(fd))
      // A refusal puts the other toggle back once the optimistic flip is undone: if
      // focus followed the flip, follow it back.
      if (!res.ok && document.activeElement?.closest('.passon')) {
        passOnFocus.keep(document.activeElement, passOnToggle, () => passOnHeading.current)
      }
      report(res, next ? 'Passed on ✓ Now share the message with the group.' : 'Stopped passing it on ✓', t)
    })
  }
  const hideNext = (origin: HTMLElement) => {
    if (!nextParty || isBusy('passOn')) return
    const ok = window.confirm(
      `Remove the link to ${nextParty.title} from your party’s page for good? Passing it on will switch off too.`,
    )
    if (!ok) return
    passOnFocus.keep(origin, passOnToggle, () => passOnHeading.current)
    const fd = base()
    fd.set('next_slug', nextParty.slug)
    const t = begin()
    start(async () => {
      markBusy('passOn')
      const res = await orOffline(hostHideNextParty(fd))
      if (!res.ok) passOnFocus.cancel()
      report(res, 'Link removed ✓', t)
    })
  }

  // "Find the date". Every date write shares one busy key (they all change the same
  // vote). Picking swaps the list for the "It's on!" message, so focus goes to its
  // Copy button; reopening swaps back, to the first "Pick this date"; removing a date
  // (its votes go with it, so it asks first) moves focus to the next row's Remove,
  // else the card's heading.
  const datesFocus = useFocusKeeper()
  const datesHeading = useRef<HTMLHeadingElement>(null)
  const [newDate, setNewDate] = useState('')
  // Each voter once (a guest who ticked three dates is one person to remove), while
  // the vote is still open or every date has passed.
  const dateVoters = useMemo(() => {
    if (!dateVote || dateVote.state === 'picked') return []
    const seen = new Map<string, { name: string; voteId: string; guestKey: string }>()
    for (const o of dateVote.options) for (const v of o.voters) if (!seen.has(v.guestKey)) seen.set(v.guestKey, v)
    return [...seen.values()]
  }, [dateVote])
  const dateOp = (
    origin: HTMLElement,
    fd: FormData,
    action: (fd: FormData) => Promise<ActionResult>,
    okMsg: string,
    target: () => HTMLElement | null,
    onOk?: () => void,
  ) => {
    if (isBusy('dates')) return // aria-disabled, not disabled: the control keeps focus
    datesFocus.keep(origin, target, () => datesHeading.current)
    const t = begin()
    start(async () => {
      markBusy('dates')
      const res = await orOffline(action(fd))
      if (res.ok) onOk?.()
      else datesFocus.cancel()
      report(res, okMsg, t)
    })
  }
  const pickDate = (origin: HTMLElement, optionId: string) => {
    const fd = base()
    fd.set('option_id', optionId)
    dateOp(origin, fd, hostPickDate, 'Date set ✓ Now tell the group.', () =>
      document.querySelector<HTMLElement>('.datevote-host .share .btn-primary'),
    )
  }
  const removeDateOption = (origin: HTMLElement, optionId: string, label: string, votes: number) => {
    if (isBusy('dates')) return
    const lost = votes === 0 ? '' : votes === 1 ? ' Its 1 vote will be lost.' : ` Its ${votes} votes will be lost.`
    if (!window.confirm(`Remove ${label} from the dates to vote on?${lost}`)) return
    const fd = base()
    fd.set('option_id', optionId)
    dateOp(origin, fd, hostRemoveDateOption, 'Date removed ✓', nearestIn(origin.closest('li'), '[data-date-remove]'))
  }
  const reopenDateVote = (origin: HTMLElement) => {
    dateOp(origin, base(), hostReopenDateVote, 'Vote reopened ✓ Guests can tick dates again.', () =>
      document.querySelector<HTMLElement>('.datevote-host [data-date-pick]'),
    )
  }
  // A voter who never replied isn't on the guest list, so the vote card is the one
  // place to remove them (votes, and anything else they added, go; they can't vote
  // again). Shares the guest list's busy key; focus moves to the next voter's
  // Remove, else the card's heading.
  const votersFocus = useFocusKeeper()
  const removeVoter = (origin: HTMLElement, name: string, voteId: string, guestKey: string) => {
    const key = `guest:${guestKey}`
    if (isBusy(key)) return // aria-disabled, not disabled: the control keeps focus
    if (!window.confirm(removeGuestConfirm(name))) return
    const fd = base()
    fd.set('vote_id', voteId)
    votersFocus.keep(origin, nearestIn(origin.closest('li'), '[data-voter-remove]'), () => datesHeading.current)
    const t = begin()
    start(async () => {
      markBusy(key)
      const res = await hostRemoveGuest(fd).catch(() => ({ ok: false as const, error: OFFLINE }))
      if (!res.ok) votersFocus.cancel()
      report(res, 'Guest removed ✓', t)
    })
  }
  const addDateOption = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const origin = (e.nativeEvent as SubmitEvent).submitter ?? e.currentTarget
    if (!newDate.trim()) {
      fail('Choose a date and time to offer.')
      return
    }
    const fd = base()
    fd.set('starts_at', newDate)
    // The form stays (unless that was the sixth date), so focus stays on its button.
    dateOp(origin as HTMLElement, fd, hostAddDateOption, 'Date added ✓', () => null, () => setNewDate(''))
  }

  // On a party picked up from another: may that party's page link here? Same
  // one-tap, optimistic shape as the guest-list switch.
  const [showOnPrev, setShowOnPrev] = useOptimistic(!!continues?.showOnPrevious)
  const toggleShowOnPrevious = () => {
    const next = !showOnPrev
    const fd = base()
    fd.set('show_on_previous', String(next))
    run(
      'showOnPrevious',
      fd,
      hostSetShowOnPrevious,
      next ? 'The last party’s page links here ✓' : 'The last party’s page no longer links here ✓',
      () => setShowOnPrev(next),
    )
  }

  const removeAnnouncement = (id: string) => {
    const fd = base()
    fd.set('announcement_id', id)
    run(`ann:${id}`, fd, deleteAnnouncement, 'Announcement removed ✓')
  }

  // The composer is controlled, so a successful post clears the state rather than
  // the form.
  const post = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    fd.set('slug', slug)
    fd.set('host_token', hostToken)
    const t = begin()
    start(async () => {
      markBusy('composer')
      try {
        const res = await postAnnouncement(fd)
        report(res, 'Update posted ✓', t)
        if (res.ok) setComposer('')
      } catch {
        fail(OFFLINE)
      }
    })
  }

  const nudge = () => {
    setComposer(NUDGE_TEXT)
    composerRef.current?.focus()
  }

  const goTo = (t: Tab) => {
    setTab(t)
    ;(mobile ? barRefs : railRefs).current[t]?.focus()
  }

  // "Add a date" in the header (no date yet): opens Settings with the cursor in
  // its When field, once that panel has rendered.
  const dateInputRef = useRef<HTMLInputElement>(null)
  const [focusDate, setFocusDate] = useState(false)
  useEffect(() => {
    if (!focusDate || tab !== 'settings') return
    const field = dateInputRef.current
    if (field) {
      field.scrollIntoView({ block: 'center' })
      field.focus({ preventScroll: true })
    }
    setFocusDate(false)
  }, [focusDate, tab])
  const addDate = () => {
    setTab('settings')
    // On a phone Settings is a menu; the When field is inside Party details.
    setOpenSetting('details')
    setFocusDate(true)
  }
  const addDateButton = (
    <button type="button" className="link-btn" onClick={addDate}>
      Add a date
    </button>
  )
  const onTabKey = (vertical: boolean) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const next = tabIndexForKey(e.key, TABS.findIndex((t) => t.key === tab), TABS.length, vertical)
    if (next < 0) return
    e.preventDefault()
    goTo(TABS[next].key)
  }

  // Logged as link_shared only when the link reached the clipboard (useCopy), like
  // ShareButtons. hostToken is empty on the signed-in owner's dashboard, where
  // recordShare resolves the party from the slug and the session instead.
  const copyGuest = () => {
    void copyText(guestUrl).then((ok) => {
      if (ok) void recordShare(hostToken, 'copy', slug)
    })
  }
  const copyFailText = `Couldn’t copy — select the link and copy it: ${guestUrl}`

  // The row's icon: the host's optimistic pick if there is one, else the saved
  // value (which is the name-based guess when items.icon is null).
  const itemIcon = (it: ItemView) => (it.id in iconOverrides ? iconOverrides[it.id] : it.icon)

  // The picker only ever yields a real key (there is no "back to the guess" cell
  // yet), so this only pins. hostSetItemIcon also accepts a blank icon to clear.
  const setItemIcon = (itemId: string, key: ItemIconKey) => {
    setIconOverrides((o) => ({ ...o, [itemId]: key }))
    const fd = base()
    fd.set('item_id', itemId)
    fd.set('icon', key)
    const t = begin()
    start(async () => {
      markBusy(`item:${itemId}`)
      const res = await orOffline(hostSetItemIcon(fd))
      if (res.ok) {
        say('Icon saved ✓', t)
        return
      }
      // Revert to whatever the server still holds.
      setIconOverrides((o) => {
        const next = { ...o }
        delete next[itemId]
        return next
      })
      fail(res.error)
    })
  }

  // The add row has its own handler rather than onSubmit, because a successful add
  // must also clear the controlled name + icon state.
  const addItem = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const fd = new FormData(form)
    fd.set('slug', slug)
    fd.set('host_token', hostToken)
    const t = begin()
    start(async () => {
      markBusy('addItem')
      const res = await orOffline(hostAddItem(fd))
      report(res, 'Item added ✓', t)
      if (res.ok) {
        form.reset()
        setNewName('')
        setNewIcon(null)
      }
    })
  }

  // An item's amount, edited inline on its bring-list row. The server floors it at
  // what guests have claimed and says so (the notice). When the edit form closes,
  // focus goes back to the row's "change" button rather than dropping to <body>.
  const qtyFocus = useFocusKeeper()
  const editQtyButton = (itemId: string) => () =>
    document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(itemId)}"] .bringrow__edit`)
  const closeQty = (itemId: string) => {
    // Only when focus is still in the edit form: a host who has moved on keeps
    // their place.
    const active = document.activeElement
    if (active?.closest('.bringrow__qty')) qtyFocus.keep(active, editQtyButton(itemId), () => listHeading.current)
    setEditingQty(null)
  }
  const openQty = (itemId: string) => {
    if (isBusy(`item:${itemId}`)) return // aria-disabled, not disabled: it may hold focus
    setEditingQty(itemId)
  }
  const saveQty = (e: FormEvent<HTMLFormElement>, itemId: string) => {
    e.preventDefault()
    if (isBusy(`item:${itemId}`)) return // aria-disabled, not disabled: Save keeps focus
    const fd = new FormData(e.currentTarget)
    fd.set('slug', slug)
    fd.set('host_token', hostToken)
    fd.set('item_id', itemId)
    // An amount typed by hand is the host's: with the rule field blank the rule is
    // cleared, or the enough card would at once offer to undo the edit.
    if (!String(fd.get('per_guests') ?? '').trim()) fd.set('per_guests', 'none')
    const t = begin()
    start(async () => {
      markBusy(`item:${itemId}`)
      const res = await orOffline(hostSetItemQty(fd))
      report(res, 'Amount saved ✓', t)
      if (res.ok) closeQty(itemId)
    })
  }

  // The enough card's two answers. Pending Undo removals are sent first, so an item
  // the host has just removed is gone before the server works the list out again.
  // The card leaves once the refreshed view has nothing to propose; focus then goes
  // to the "Still needed" heading below it.
  const enoughFocus = useFocusKeeper()
  const answerEnough = (origin: HTMLElement, keep: boolean) => {
    if (isBusy('enough')) return // aria-disabled, not disabled: the button keeps focus
    enoughFocus.keep(origin, () => stillNeededHeading.current)
    const fd = base()
    if (keep) fd.set('item_ids', enoughChanges.map((c) => c.itemId).join(','))
    const t = begin()
    start(async () => {
      markBusy('enough')
      await removals.flush()
      const res = await orOffline((keep ? hostKeepAsIs : hostApplyEnough)(fd))
      if (!res.ok) enoughFocus.cancel()
      report(res, keep ? 'Kept as it is ✓' : 'List updated ✓', t)
    })
  }

  // "Add to list" on the food-needs card: the server names and sizes the item. The
  // button is replaced by "On the list ✓" once the refreshed page shows the item,
  // so focus moves to that line (or the card's heading).
  const foodFocus = useFocusKeeper()
  const addFoodItem = (origin: HTMLElement, need: DietaryKey) => {
    if (isBusy(`food:${need}`)) return // aria-disabled, not disabled: the button keeps focus
    foodFocus.keep(
      origin,
      () => document.querySelector<HTMLElement>(`[data-need="${need}"] .foodneeds__on`),
      () => foodHeading.current,
    )
    const fd = base()
    fd.set('need', need)
    const t = begin()
    start(async () => {
      markBusy(`food:${need}`)
      // The card is worked out without rows waiting on their Undo; the server reads
      // the tables, so send those removals first (as answerEnough does).
      await removals.flush()
      const res = await orOffline(hostAddFoodItem(fd))
      if (!res.ok) foodFocus.cancel()
      report(res, 'Added to the bring-list ✓', t)
    })
  }

  // After an Undo, focus goes back to the restored row's control (next frame,
  // once the row is back in the DOM).
  const focusLater = (selector: string) =>
    requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus())
  const guestMenuButton = (guestKey: string) => `[data-guest-key="${CSS.escape(guestKey)}"] .menu__btn`
  const guestRow = (guestKey: string) => document.querySelector<HTMLElement>(`[data-guest-key="${CSS.escape(guestKey)}"]`)

  // A removal that hides the row holding focus would drop focus to <body>. Note
  // the rows after it (then before it) now; once the hide has rendered, if the
  // row has gone, focus the nearest one's `control`, else the panel heading. A
  // row that is still there (only part of it went) keeps focus on its own button.
  const keepFocusNear = (row: HTMLElement | null, control: string, heading: HTMLElement | null) => {
    const near: Element[] = []
    for (let el = row?.nextElementSibling; el; el = el.nextElementSibling) near.push(el)
    for (let el = row?.previousElementSibling; el; el = el.previousElementSibling) near.push(el)
    requestAnimationFrame(() => {
      if (row?.isConnected) return
      const a = document.activeElement
      if (a && a !== document.body) return // the host has already moved on
      const next = near.find((el) => el.isConnected)?.querySelector<HTMLElement>(control)
      ;(next ?? heading)?.focus()
    })
  }
  const guestsHeading = useRef<HTMLHeadingElement>(null)
  const listHeading = useRef<HTMLHeadingElement>(null)
  const stillNeededHeading = useRef<HTMLHeadingElement>(null)
  const foodHeading = useRef<HTMLHeadingElement>(null)
  const photosHeading = useRef<HTMLHeadingElement>(null)

  // A photo removal isn't delayed-commit: its tile goes only when the server has
  // deleted the file and the page refreshes. keepFocusNear's single frame is too
  // soon, so the focus keeper waits for the tile to leave, then lands on the
  // nearest remaining photo's remove button, else the section heading.
  const photoFocus = useFocusKeeper()
  const keepPhotoFocus = (origin: HTMLElement) =>
    photoFocus.keep(origin, nearestIn(origin.closest('li'), 'button.host-photos__x'), () => photosHeading.current)
  // A failed (or thrown) removal leaves the tile, so the pending move is dropped.
  const cancelPhotoFocusOnFailure =
    (action: (fd: FormData) => Promise<ActionResult>) =>
    (fd: FormData): Promise<ActionResult> =>
      action(fd).then(
        (res) => {
          if (!res.ok) photoFocus.cancel()
          return res
        },
        (e: unknown) => {
          photoFocus.cancel()
          throw e
        },
      )

  // Removing a bring-list item also drops every guest's claim on it, so it waits
  // for the Undo window like the other quick removals.
  const removeItem = (itemId: string) => {
    keepFocusNear(
      document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(itemId)}"]`),
      '.bringrow__remove',
      listHeading.current,
    )
    removals.remove({
      hide: [`item:${itemId}`],
      label: 'Item removed',
      commit: () => {
        const fd = base()
        fd.set('item_id', itemId)
        return hostRemoveItem(fd)
      },
      onUndo: () => focusLater(`[data-item-id="${CSS.escape(itemId)}"] .bringrow__remove`),
    })
  }
  const deleteClaim = (claimId: string, guestKey: string) => deleteClaims([claimId], guestKey)
  // One action call per claim: the server scopes each by the derived party_id.
  // The first failure stops the run and brings back the claims not yet deleted
  // (the ones before it are gone, and must not flash back up).
  const deleteClaims = (claimIds: string[], guestKey: string) => {
    keepFocusNear(guestRow(guestKey), '.menu__btn', guestsHeading.current)
    removals.remove({
      hide: claimIds.map((id) => `claim:${id}`),
      label: claimIds.length === 1 ? 'Claim removed' : 'Claims removed',
      commit: async () => {
        for (const [i, id] of claimIds.entries()) {
          const fd = base()
          fd.set('claim_id', id)
          const res = await orOffline(hostDeleteClaim(fd))
          if (!res.ok) return { ...res, restore: claimIds.slice(i).map((c) => `claim:${c}`) }
        }
        return { ok: true }
      },
      onUndo: () => focusLater(guestMenuButton(guestKey)),
    })
  }
  const reassignClaim = (claimId: string, key: string) => {
    const name = window.prompt('Reassign this to which name?')
    if (!name || !name.trim()) return
    const fd = base()
    fd.set('claim_id', claimId)
    fd.set('guest_name', name.trim())
    run(key, fd, hostReassignClaim, 'Reassigned ✓')
  }
  const deleteSong = (songId: string) => {
    const fd = base()
    fd.set('song_id', songId)
    run(`song:${songId}`, fd, hostDeleteSong, 'Song removed ✓')
  }
  const deleteRsvp = (rsvpId: string, guestKey: string) => {
    keepFocusNear(guestRow(guestKey), '.menu__btn', guestsHeading.current)
    removals.remove({
      hide: [`rsvp:${rsvpId}`],
      label: 'RSVP removed',
      commit: () => {
        const fd = base()
        fd.set('rsvp_id', rsvpId)
        return hostDeleteRsvp(fd)
      },
      onUndo: () => focusLater(guestMenuButton(guestKey)),
    })
  }
  // `photoOrigin`: "Remove uploader…" on a photo tile, whose tile goes too.
  const removeGuest = (name: string, field: RemoveGuestField, id: string, key: string, photoOrigin?: HTMLElement) => {
    if (photoOrigin && isBusy(key)) return // aria-disabled, not disabled: it keeps focus
    if (!window.confirm(removeGuestConfirm(name))) return
    const fd = base()
    fd.set(field, id)
    if (photoOrigin) {
      keepPhotoFocus(photoOrigin)
      run(key, fd, cancelPhotoFocusOnFailure(hostRemoveGuest), 'Guest removed ✓')
      return
    }
    run(key, fd, hostRemoveGuest, 'Guest removed ✓')
  }
  const deletePhoto = (photoId: string, origin: HTMLElement) => {
    if (isBusy(`photo:${photoId}`)) return // aria-disabled, not disabled: it keeps focus
    if (!window.confirm('Remove this photo? This cannot be undone.')) return
    const fd = base()
    fd.set('photo_id', photoId)
    keepPhotoFocus(origin)
    run(`photo:${photoId}`, fd, cancelPhotoFocusOnFailure(hostDeletePhoto), 'Photo removed ✓')
  }
  // The picked file is shrunk in the browser first, so a phone photo fits under the
  // platform's request-body cap; the action still re-encodes and checks it.
  const submitCover = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const picked = new FormData(form).get('cover')
    // A zero-byte pick is usually an iCloud photo not yet downloaded to the device.
    if (!(picked instanceof File) || picked.size === 0) {
      fail("That file is empty. If it's in iCloud, open it in Photos first, then try again.")
      form.reset()
      return
    }
    const t = begin()
    start(async () => {
      markBusy('cover')
      const shrunk = await shrinkForUpload(picked)
      if (!shrunk.ok) {
        fail(shrunk.error)
      } else {
        const fd = base()
        fd.set('cover', shrunk.file)
        const res = await orOffline(hostSetCover(fd))
        report(res, 'Cover updated ✓', t)
      }
      form.reset() // allow re-picking the same file
    })
  }
  const removeCover = () => {
    const fd = base()
    run('cover', fd, hostRemoveCover, 'Cover removed ✓')
  }
  // Irreversible, and the host link is often opened on a phone — so the button is
  // gated on typing DELETE, not a single tap. On success the party (and this page)
  // no longer exist, so leave for the landing page rather than revalidating.
  const deleteParty = () => {
    const t = begin()
    start(async () => {
      markBusy('party')
      await removals.flush()
      const res = await orOffline(hostDeleteParty(base()))
      if (res.ok) window.location.href = '/'
      else fail(res.error)
    })
  }
  // Kick off the OAuth export. On success the action returns a Spotify authorize
  // URL — navigate the top-level window to it (the callback returns here).
  const exportToSpotify = () => {
    const t = begin()
    start(async () => {
      markBusy('spotify')
      await removals.flush()
      const res = await orOffline(beginSpotifyExport(base()))
      if (res.ok) window.location.assign(res.url)
      else fail(res.error)
    })
  }

  const panel = (t: Tab) => ({
    id: `host-panel-${t}`,
    role: 'tabpanel' as const,
    'aria-labelledby': `host-tab-${t}`,
    hidden: tab !== t,
    className: 'host-panel',
  })

  // `bar` is the mobile tab bar (icons, horizontal keys, its own ids); otherwise the rail.
  const tabButton = (t: (typeof TABS)[number], bar: boolean) => {
    const className = bar ? 'host-tabbar__item' : 'host-rail__item'
    const withIcon = bar
    return (
    <button
      key={t.key}
      ref={(el) => {
        ;(bar ? barRefs : railRefs).current[t.key] = el
      }}
      id={`${bar ? 'host-tabbar' : 'host-tab'}-${t.key}`}
      type="button"
      role="tab"
      aria-selected={tab === t.key}
      aria-controls={`host-panel-${t.key}`}
      tabIndex={tab === t.key ? 0 : -1}
      className={`${className}${tab === t.key ? ` ${className}--on` : ''}`}
      onClick={() => setTab(t.key)}
      onKeyDown={onTabKey(!bar)}
    >
      {withIcon && <span className={`${className}__icon`} aria-hidden>{t.icon}</span>}
      <span>{t.label}</span>
      {!withIcon && t.key === 'guests' && rsvps.length > 0 && (
        <span className="host-rail__count">{rsvps.length}</span>
      )}
      {!withIcon && t.key === 'list' && items.length > 0 && (
        <span className="host-rail__count">{stillNeeded} open</span>
      )}
    </button>
    )
  }

  // The composer avatar: the host's name when they've given one, else the title.
  const hostLabel = details.host_name?.trim() || details.title

  const costPence = previewPence(costText)
  const perPerson = costPence != null && going > 0 ? suggestedPerPersonPence(costPence, going) : null

  // The bring-list add row — on the Bring-list panel and, compact, under Still needed.
  const addRow = (
    <>
      <form onSubmit={addItem} className="item-add">
        <IconPicker size={46} value={newIcon} guess={guessItemIcon(newName)} onChange={setNewIcon} disabled={locked} />
        <input
          className="input"
          name="name"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Add an item"
          aria-label="New item"
          required
          maxLength={120}
        />
        <input className="input input--qty" type="number" name="qty_needed" min={0} defaultValue={1} aria-label="Quantity needed" />
        <button className="btn btn-primary" type="submit" disabled={isBusy('addItem')}>
          Add
        </button>
        {/* Blank means "guess it from the name" — formObject maps '' to undefined. */}
        <input type="hidden" name="icon" value={newIcon ?? ''} />
        {/* Optional: the amount then follows who's coming, through the enough card. */}
        <label className="item-add__rule">
          1 for every
          <input
            className="input input--rule"
            type="number"
            name="per_guests"
            min={1}
            max={1000}
            inputMode="numeric"
            aria-label="One for every how many guests (optional)"
          />
          guests <span className="optional">(optional)</span>
        </label>
      </form>
      {/* An empty name hides the hint but keeps its height, so the row doesn't jump. */}
      <p className="hint item-add__hint" style={{ visibility: newName.trim() ? 'visible' : 'hidden' }}>
        {newIcon ? (
          <>
            Icon: <em>{ITEM_ICON_LABELS[newIcon]}</em>
          </>
        ) : (
          <>
            We guessed <em>{ITEM_ICON_LABELS[guessItemIcon(newName)]}</em> — tap the icon to change it.
          </>
        )}
      </p>
    </>
  )

  const fillClassFor = (ratio: number) =>
    ratio >= 1 ? 'needbar__fill--done' : ''

  const privacySwitch = (
    <button
      type="button"
      role="switch"
      aria-checked={guestListOn}
      aria-label="Show who's coming"
      className="switch"
      disabled={locked}
      onClick={toggleGuestList}
    >
      <span className="switch__knob" aria-hidden />
    </button>
  )

  const remindSwitch = (
    <button
      type="button"
      role="switch"
      aria-checked={remindOn}
      aria-label="Remind me next year"
      className="switch"
      disabled={locked}
      onClick={toggleRemind}
    >
      <span className="switch__knob" aria-hidden />
    </button>
  )
  const showOnPrevSwitch = (
    <button
      type="button"
      role="switch"
      aria-checked={showOnPrev}
      aria-label="Show the last party's guests where the next one is"
      className="switch"
      disabled={locked}
      onClick={toggleShowOnPrevious}
    >
      <span className="switch__knob" aria-hidden />
    </button>
  )
  const showOnPrevSub = continues
    ? `Picked up from ${continues.title}. When this is on, its page links here, so its guests can see when and where this party is.`
    : ''

  const remindSub = remindNextYear?.canSet
    ? 'Email me 11 months after the party so I can host it again.'
    : remindNextYear?.saved
      ? 'Sign in to the account this party is saved to, then you can ask for an email 11 months after the party to host it again.'
      : 'Save this party to your account, then you can ask for an email 11 months after the party to host it again.'

  const deleteConfirm = (
    <>
      <p className="muted" style={{ marginTop: 0 }}>
        Permanently removes the party page, every RSVP, claim, song and photo, and the guest
        link stops working. This cannot be undone.
      </p>
      <label className="label" htmlFor="confirm-delete">
        Type <strong>DELETE</strong> to confirm
      </label>
      <input
        id="confirm-delete"
        className="input"
        value={confirmText}
        onChange={(e) => setConfirmText(e.target.value)}
        autoComplete="off"
        placeholder="DELETE"
      />
      <button
        className="btn btn-danger btn-block"
        type="button"
        disabled={isBusy('party') || confirmText !== 'DELETE'}
        style={{ marginTop: 10 }}
        onClick={deleteParty}
      >
        Delete party permanently
      </button>
    </>
  )

  return (
    <div className="host-grid">
      {/* Both chromes render on every pass so a phone has its header and tab bar on
          first paint (useMediaQuery is false until hydration); globals.css shows the
          rail ≥900px and the strip + bar below. The hidden one is display:none, so
          assistive tech only ever sees one tablist. */}
      <div className="host-mobile-head">
        <Link href={backHref} className="back">
          {backLabel}
        </Link>
        <button className="btn btn-primary btn-sm" type="button" onClick={copyGuest}>
          {copied ? 'Copied!' : 'Copy guest link'}
        </button>
        <CopyStatus copied={copied} failed={copyFailed} failText={copyFailText} />
        <div className="host-mobile-head__title">
          <span className="eyebrow">Hosting</span>
          <h1>{details.title}</h1>
          <p className="muted">
            {whenLabel ?? (dateVote ? DATE_TBD : addDateButton)}
            {whenRelative ? ` · ${whenRelative}` : ''}
          </p>
        </div>
      </div>
      <nav className="host-tabbar" aria-label="Manage your party">
        <div className="host-tabbar__list" role="tablist">
          {TABS.map((t) => tabButton(t, true))}
        </div>
      </nav>

      <aside className="host-rail">
        <Link href={backHref} className="back">
          {backLabel}
        </Link>
        <span className="eyebrow">Hosting</span>
        <h1 className="host-rail__title">{details.title}</h1>
        <p className="host-rail__when">
          {whenLabel ?? (dateVote ? DATE_TBD : addDateButton)}
          {whenRelative ? ` · ${whenRelative}` : ''}
        </p>
        <nav className="host-rail__nav" aria-label="Manage your party">
          <div className="host-rail__list" role="tablist" aria-orientation="vertical">
            {TABS.map((t) => tabButton(t, false))}
          </div>
        </nav>
        <button className="btn btn-primary btn-block" type="button" onClick={copyGuest}>
          {copied ? 'Copied!' : 'Copy guest link'}
        </button>
        <CopyStatus copied={copied} failed={copyFailed} failText={copyFailText} />
        <a href={guestUrl} target="_blank" rel="noopener" className="btn btn-ghost btn-block">
          Preview invite
        </a>
        {/* One install note per page: this one on the wide layout, the settings
            foot's on mobile (the rail is hidden there, but would still listen). */}
        {!mobile && <InstallPrompt variant="note" />}
      </aside>

      <div className="host-main">

        {/* ---------- OVERVIEW ---------- */}
        <div {...panel('overview')}>
          {dateVote && !isOver && (
            <section className="card datevote-host" aria-labelledby="datevote-title">
              <h2 className="card__title" id="datevote-title" ref={datesHeading} tabIndex={-1}>
                {dateVote.state === 'picked' ? 'It’s on!' : 'Find the date'}
              </h2>
              {dateVote.state === 'picked' ? (
                <>
                  <p className="muted datevote-host__lead">
                    {whenLabel ? `${details.title} is on ${whenLabel}. ` : ''}Send this to the group so
                    they can reply.
                  </p>
                  {whenLabel && (
                    <ShareButtons
                      url={guestUrl}
                      share={{ mode: 'host', hostToken, slug }}
                      message={itsOnMessage({
                        title: details.title,
                        // Guests may be on another clock: a non-UK party says whose.
                        whenLabel: timeZone === 'Europe/London' ? whenLabel : `${whenLabel} ${zoneLabel(timeZone)}`,
                        url: guestUrl,
                      })}
                      subject={ITS_ON_SUBJECT}
                    />
                  )}
                  {dateVote.canReopen && (
                    <button
                      type="button"
                      className="link-btn datevote-host__reopen"
                      aria-disabled={isBusy('dates') || undefined}
                      onClick={(e) => reopenDateVote(e.currentTarget)}
                    >
                      Reopen the vote
                    </button>
                  )}
                </>
              ) : (
                <>
                  <p className="muted datevote-host__lead">
                    {dateVote.state === 'open'
                      ? `${dateVote.voterCount} ${dateVote.voterCount === 1 ? 'guest has' : 'guests have'} voted. Pick a date when you’re ready: guests can reply once it’s set.`
                      : 'Every date offered has passed. Offer a new one, or set the date in Settings.'}
                  </p>
                  <ul className="datevote-host__list">
                    {dateVote.options.map((o) => (
                      <li key={o.id} className="datevote-host__row">
                        <div className="datevote-host__main">
                          <span className="datevote-host__when">
                            {o.whenLabel}
                            {o.past && <span className="muted"> · passed</span>}
                          </span>
                          <span className="datevote-host__count">{votesLabel(o.count)}</span>
                          {o.voters.length > 0 && (
                            <span className="datevote-host__names">{o.voters.map((v) => v.name).join(', ')}</span>
                          )}
                        </div>
                        <div className="datevote-host__actions">
                          {dateVote.canPick && !o.past && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              data-date-pick
                              aria-label={`Pick ${o.whenLabel}`}
                              aria-disabled={isBusy('dates') || undefined}
                              onClick={(e) => pickDate(e.currentTarget, o.id)}
                            >
                              Pick this date
                            </button>
                          )}
                          {/* Never the last date: removing it would end the vote and
                              take this whole card (and focus) with it. The host sets
                              the date in Settings instead. */}
                          {dateVote.options.length > 1 && (
                            <button
                              type="button"
                              className="link-btn"
                              data-date-remove
                              aria-label={`Remove ${o.whenLabel}`}
                              aria-disabled={isBusy('dates') || undefined}
                              onClick={(e) => removeDateOption(e.currentTarget, o.id, o.whenLabel, o.count)}
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                  {dateVoters.length > 0 && (
                    <div className="datevote-host__voters">
                      <h3 className="datevote-host__subtitle">Who voted</h3>
                      <ul className="datevote-host__list">
                        {dateVoters.map((v) => (
                          <li key={v.guestKey} className="datevote-host__row">
                            <span className="datevote-host__when">{v.name}</span>
                            <button
                              type="button"
                              className="link-btn"
                              data-voter-remove
                              aria-label={`Remove from party: ${v.name}`}
                              aria-disabled={isBusy(`guest:${v.guestKey}`) || undefined}
                              onClick={(e) => removeVoter(e.currentTarget, v.name, v.voteId, v.guestKey)}
                            >
                              Remove from party…
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {dateVote.canAddOption && (
                    <form className="datevote-host__add" onSubmit={addDateOption} noValidate>
                      <label className="label">
                        Offer another date
                        <input
                          className="input"
                          type="datetime-local"
                          value={newDate}
                          onChange={(e) => setNewDate(e.target.value)}
                        />
                      </label>
                      <button type="submit" className="btn btn-ghost btn-sm" aria-disabled={isBusy('dates') || undefined}>
                        Add date
                      </button>
                    </form>
                  )}
                </>
              )}
            </section>
          )}
          {/* A plain link: /create recognises the host by cookie or session, so the
              host token never enters the URL. Guests and their emails stay here. */}
          {isOver && (
            <section className="card host-again">
              <div>
                <h2 className="card__title">Host this again</h2>
                <p className="muted">
                  Start the next one with this bring-list, place and details. Your guest list
                  stays with this party.
                </p>
              </div>
              <Link href={`/create?from=${slug}`} className="btn btn-primary">
                Host this again
              </Link>
            </section>
          )}
          {(passOn?.canSet || nextParty) && (
            <section className="card passon" aria-labelledby="passon-title">
              <h2 className="card__title" id="passon-title" ref={passOnHeading} tabIndex={-1}>
                Pass it on
              </h2>
              {passOnOn ? (
                <>
                  <p className="muted passon__lead">
                    Send this to the group. A guest who picks it up starts the next one with this
                    party&rsquo;s name and bring-list, never the place, the guest list or anyone&rsquo;s email.
                  </p>
                  <ShareButtons
                    url={guestUrl}
                    share={{ mode: 'host', hostToken, slug, surface: 'pass_on' }}
                    message={passOnShareMessage({ title: details.title, hostName: details.host_name, url: guestUrl })}
                  />
                  <button
                    type="button"
                    className="link-btn passon__stop"
                    data-passon-toggle
                    aria-disabled={isBusy('passOn') || undefined}
                    onClick={(e) => togglePassOn(e.currentTarget, false)}
                  >
                    Stop passing it on
                  </button>
                </>
              ) : passOn?.canSet ? (
                <div className="passon__off">
                  <p className="muted passon__lead">
                    Hand the next one to a guest. They start with this party&rsquo;s name and
                    bring-list, never the place, the guest list or anyone&rsquo;s email.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    data-passon-toggle
                    aria-disabled={isBusy('passOn') || undefined}
                    onClick={(e) => togglePassOn(e.currentTarget, true)}
                  >
                    Pass it on
                  </button>
                </div>
              ) : null}
              {nextParty && (
                <div className="passon__next">
                  <p>
                    <strong>{nextPartyHeading(nextParty.hostName)}</strong>:{' '}
                    <a href={`/p/${nextParty.slug}`} target="_blank" rel="noopener">
                      {nextParty.title}
                    </a>
                    . Your party&rsquo;s page links to it.
                  </p>
                  <button
                    type="button"
                    className="link-btn"
                    aria-disabled={isBusy('passOn') || undefined}
                    onClick={(e) => hideNext(e.currentTarget)}
                  >
                    Remove link
                  </button>
                </div>
              )}
            </section>
          )}
          <div className="num-row">
            <div className="num num--go">
              <span className="num__fig"><CountUp value={going} /></span>
              <span className="num__label">going</span>
            </div>
            <div className="num num--maybe">
              <span className="num__fig"><CountUp value={maybe} /></span>
              <span className="num__label">maybe</span>
            </div>
            <div className="num">
              <span className="num__fig"><CountUp value={stillNeeded} /></span>
              <span className="num__label">{stillNeeded === 1 ? 'item open' : 'items open'}</span>
            </div>
            <div className="num">
              <span className="num__fig"><CountUp value={songs.length} /></span>
              <span className="num__label">{songs.length === 1 ? 'song' : 'songs'}</span>
            </div>
          </div>

          {enough && enoughChanges.length > 0 && (
            <section className="card enough" aria-labelledby="enough-title">
              <div>
                <h2 className="card__title" id="enough-title">Have we got enough?</h2>
                <p className="enough__summary">
                  {enough.headcountLabel}. {enoughChanges.map((c) => c.label).join(', ')}
                </p>
                <p className="hint">Guests see the new amounts once you update the list.</p>
              </div>
              <div className="enough__actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  aria-disabled={isBusy('enough') || undefined}
                  onClick={(e) => answerEnough(e.currentTarget, false)}
                >
                  Update list
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  aria-disabled={isBusy('enough') || undefined}
                  onClick={(e) => answerEnough(e.currentTarget, true)}
                >
                  Keep as is
                </button>
              </div>
            </section>
          )}

          <section className="card composer" aria-label="Post an update">
            <form onSubmit={post} className="composer__row">
              <span className="avatar composer__avatar" style={avatarStyle(hostLabel)} aria-hidden>
                {initialOf(hostLabel)}
              </span>
              <input
                ref={composerRef}
                className="input input--pill composer__input"
                name="body"
                value={composer}
                onChange={(e) => setComposer(e.target.value)}
                required
                maxLength={ANNOUNCEMENT_MAX_CHARS}
                placeholder="Tell your guests something — a change of plan, where to park…"
                aria-label="Update for your guests"
              />
              <label className="label label--check composer__email">
                <input type="checkbox" name="email_guests" defaultChecked /> Email guests
              </label>
              <button className="btn btn-primary" type="submit" disabled={isBusy('composer')}>
                Post
              </button>
            </form>
          </section>

          <div className="host-cols host-cols--tight">
            <section className="card">
              <div className="card__head">
                <h2 ref={stillNeededHeading} tabIndex={-1} className="card__title">Still needed</h2>
                <button type="button" className="link-btn" onClick={() => goTo('list')}>
                  Edit list →
                </button>
              </div>
              {items.length === 0 ? (
                <p className="muted" style={{ marginTop: 0 }}>No items on the bring-list yet.</p>
              ) : needed.length === 0 ? (
                <p className="ok" style={{ marginTop: 0 }}>Everything&rsquo;s sorted ✓</p>
              ) : (
                <ul className="needlist">
                  {(mobile ? needed.slice(0, 4) : needed).map((it) => {
                    const have = it.qty_needed - it.remaining
                    const ratio = it.qty_needed > 0 ? have / it.qty_needed : 1
                    return (
                      <li key={it.id}>
                        <button type="button" className="needlist__row" onClick={() => goTo('list')}>
                          <span className="needlist__top">
                            <span className="needlist__name">{it.name}</span>
                            <span className="needlist__count">
                              {have} of {it.qty_needed}
                            </span>
                          </span>
                          <span className="needbar__track needbar__track--thin" aria-hidden>
                            <span
                              className={`needbar__fill ${fillClassFor(ratio)}`}
                              style={{ width: `${Math.min(100, Math.round(ratio * 100))}%` }}
                            />
                          </span>
                        </button>
                      </li>
                    )
                  })}
                  {mobile && needed.length > 4 && (
                    <li>
                      <button type="button" className="link-btn" onClick={() => goTo('list')}>
                        + {needed.length - 4} more
                      </button>
                    </li>
                  )}
                </ul>
              )}
              <div className="needlist__add">{addRow}</div>
            </section>

            <section className="card">
              <div className="card__head">
                <h2 className="card__title">Responses</h2>
                {rsvps.length > 0 && (
                  <button type="button" className="link-btn" onClick={() => goTo('guests')}>
                    All guests →
                  </button>
                )}
              </div>
              {rsvps.length === 0 ? (
                <p className="muted" style={{ marginTop: 0 }}>
                  No replies yet. Share the guest link to get things going.
                </p>
              ) : (
                <ul className="responses">
                  {STATUSES.map((s) => {
                    const rows = byStatus(s)
                    const names = rows.map((r) => r.guest_name)
                    return (
                      <li key={s} className="responses__row">
                        <span className={`badge badge--${s}`}>{STATUS_LABEL[s]}</span>
                        <span className="avatar-stack" aria-hidden>
                          {rows.slice(0, 5).map((r) => (
                            <span key={r.id} className="avatar avatar--sm" style={avatarStyle(r.guest_name)}>
                              {initialOf(r.guest_name)}
                            </span>
                          ))}
                        </span>
                        <span className="responses__names">
                          {names.length === 0 ? <span className="muted">—</span> : nameList(names)}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
              {maybe > 0 && (
                <p className="responses__nudge">
                  {nameList(byStatus('maybe').map((r) => r.guest_name))}{' '}
                  {maybe === 1 ? 'is' : 'are'} still a maybe.{' '}
                  <button type="button" className="link-btn" onClick={nudge}>
                    Nudge them
                  </button>
                </p>
              )}
            </section>
          </div>

          {announcements.length > 0 && (
            <section className="card">
              <h2 className="card__title">Recent updates</h2>
              <ul className="announce-list" style={{ marginTop: 0 }}>
                {announcements.map((a) => (
                  <li key={a.id} className="announce-list__item">
                    <div>
                      <p className="announce-list__body">{a.body}</p>
                      <p className="announce__when">{a.whenLabel}</p>
                    </div>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => removeAnnouncement(a.id)}
                      disabled={isBusy(`ann:${a.id}`)}
                    >
                      Delete
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <FeedbackLink where="host" />
        </div>

        {/* ---------- GUESTS ---------- */}
        <div {...panel('guests')}>
          <div className="panel-head">
            <h2 ref={guestsHeading} tabIndex={-1}>Guests</h2>
            <p className="muted">
              {going} going · {maybe} maybe · {cant} can&rsquo;t
            </p>
          </div>
          {/* Toggle buttons, not radios: a radiogroup promises arrow-key roving. */}
          <div className="segfilter" role="group" aria-label="Filter guests">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={guestFilter === f.key}
                className={`segfilter__opt${guestFilter === f.key ? ' segfilter__opt--on' : ''}`}
                onClick={() => setGuestFilter(f.key)}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="host-cols host-cols--roster">
            <section className="card">
              <ul className="guestrows">
                {shownGuests.map((g) => {
                  const bring = g.claims.map((c) => (c.qty > 1 ? `${c.item} · ${c.qty}` : c.item))
                  const sub = [
                    bring.length ? bring.join(', ') : null,
                    g.songs > 0 ? `${g.songs} song${g.songs === 1 ? '' : 's'}` : null,
                  ].filter(Boolean)
                  return (
                    <li key={g.key} className="guestrow" data-guest-key={g.key}>
                      <span className="avatar" style={avatarStyle(g.name)} aria-hidden>
                        {initialOf(g.name)}
                      </span>
                      <span className="guestrow__text">
                        <span className="guestrow__name">
                          {g.name}
                          {g.partySize > 1 ? <span className="muted"> +{g.partySize - 1}</span> : null}
                        </span>
                        <span className="guestrow__sub">{sub.length ? sub.join(' · ') : 'Nothing claimed yet'}</span>
                      </span>
                      {g.status ? (
                        <span className={`badge badge--${g.status}`}>{STATUS_LABEL[g.status]}</span>
                      ) : (
                        <span className="badge">No RSVP</span>
                      )}
                      {g.removeId ? (
                        <RowMenu
                          label={`Actions for ${g.name}`}
                          items={[
                            ...(g.rsvpId
                              ? [{ text: 'Remove RSVP', onSelect: () => deleteRsvp(g.rsvpId!, g.key) }]
                              : []),
                            ...g.claims.flatMap((c) => [
                              { text: `Reassign ${c.item}…`, onSelect: () => reassignClaim(c.id, `guest:${g.key}`) },
                              { text: `Remove ${c.item}`, onSelect: () => deleteClaim(c.id, g.key) },
                            ]),
                            ...(g.claims.length > 1
                              ? [
                                  {
                                    text: 'Remove all their claims',
                                    danger: true,
                                    onSelect: () => deleteClaims(g.claims.map((c) => c.id), g.key),
                                  },
                                ]
                              : []),
                            {
                              text: 'Remove from party…',
                              danger: true,
                              onSelect: () => removeGuest(g.name, g.removeId!.field, g.removeId!.id, `guest:${g.key}`),
                            },
                          ].map((it) => ({ ...it, disabled: isBusy(`guest:${g.key}`) }))}
                        />
                      ) : (
                        <span className="menu" aria-hidden />
                      )}
                    </li>
                  )
                })}
                {shownGuests.length === 0 && (
                  <li className="muted guestrows__empty">
                    {guests.length === 0 ? 'No guests yet.' : 'Nobody in this group yet.'}
                  </li>
                )}
              </ul>
            </section>

            <div>
              {foodNeeds && (
                <section className="card foodneeds" aria-labelledby="foodneeds-title">
                  <h2 ref={foodHeading} tabIndex={-1} className="card__title" id="foodneeds-title">
                    Food needs
                  </h2>
                  <p className="hint foodneeds__hint">
                    {foodNeeds.summary}. Only you see these. An item you add goes on the bring
                    list every guest sees; for a nut allergy, halal or kosher it asks for one,
                    not how many ticked it.
                  </p>
                  <ul className="foodneeds__list">
                    {foodNeeds.needs.map((n) => (
                      <li key={n.key} className="foodneeds__row" data-need={n.key}>
                        <span className="foodneeds__text">
                          <span className="foodneeds__label">
                            {n.label} <span className="muted">×{n.count}</span>
                          </span>
                          <span className="foodneeds__names">{n.names.join(', ')}</span>
                        </span>
                        {n.covered ? (
                          <span className="foodneeds__on" tabIndex={-1}>
                            On the list ✓
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            aria-disabled={isBusy(`food:${n.key}`) || undefined}
                            aria-label={`Add ${n.itemName} ×${n.itemQty} to the bring-list`}
                            onClick={(e) => addFoodItem(e.currentTarget, n.key)}
                          >
                            Add to list
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section className="card">
                <div className="card__head">
                  <h2 className="card__title">Playlist</h2>
                  {spotifyEnabled && (
                    <button type="button" className="link-btn" onClick={exportToSpotify} disabled={isBusy('spotify') || songs.length === 0}>
                      {spotifyPlaylistUrl ? 'Re-sync to Spotify' : 'Create on Spotify'}
                    </button>
                  )}
                </div>
                {spotifyEnabled && spotifyResult && (
                  <p className={spotifyResult.ok ? 'ok' : 'error'} role="status" style={{ marginTop: 0 }}>
                    {spotifyResult.ok
                      ? `Added ${spotifyResult.addedCount} song${spotifyResult.addedCount === 1 ? '' : 's'} to Spotify${
                          spotifyResult.skipped.length
                            ? `; ${spotifyResult.skipped.length} skipped (${spotifyResult.skipped.slice(0, 3).join(', ')}${spotifyResult.skipped.length > 3 ? '…' : ''})`
                            : ''
                        }.`
                      : (spotifyResult.error ?? 'Spotify export failed.')}
                  </p>
                )}
                <ul className="roster">
                  {songs.map((s) => (
                    <li key={s.id} className="roster__row">
                      <span>
                        <span className="song-note" aria-hidden>♪</span>
                        {s.title}
                        {s.artist ? <span className="muted"> · {s.artist}</span> : null}
                        {s.added_by_name ? <span className="muted"> · {s.added_by_name}</span> : null}
                      </span>
                      <button className="link-btn" onClick={() => deleteSong(s.id)} disabled={isBusy(`song:${s.id}`)}>
                        remove
                      </button>
                    </li>
                  ))}
                  {songs.length === 0 && <li className="muted">No songs yet.</li>}
                </ul>
                {spotifyEnabled && spotifyPlaylistUrl && (
                  <p className="hint" style={{ marginTop: 8 }}>
                    <a href={spotifyPlaylistUrl} target="_blank" rel="noreferrer">
                      Open on Spotify ↗
                    </a>
                    {spotifySyncedLabel && ` · Last synced ${spotifySyncedLabel}`}
                  </p>
                )}
              </section>

              <section className="card">
                <h2 ref={photosHeading} tabIndex={-1} className="card__title">
                  Guest photos
                </h2>
                {photos.length === 0 ? (
                  <p className="muted" style={{ marginTop: 0 }}>
                    No photos yet. They&rsquo;ll appear here as guests add them to the recap.
                  </p>
                ) : (
                  <>
                    <p className="hint" style={{ marginTop: 0 }}>
                      {photos.length} photo{photos.length === 1 ? '' : 's'} on your party page. You can
                      remove any of them.
                    </p>
                    <ul className="host-photos">
                      {photos.map((p, i) => (
                        <li key={p.id} className="host-photos__item">
                          <img
                            {...photoImgProps(p.image_url, 'host')}
                            alt={p.added_by_name ? `Photo by ${p.added_by_name}` : 'Guest photo'}
                            loading="lazy"
                            decoding="async"
                          />
                          <span className="host-photos__by">{p.added_by_name ?? 'Guest'}</span>
                          <button
                            type="button"
                            className="host-photos__x"
                            aria-disabled={isBusy(`photo:${p.id}`) || undefined}
                            aria-label={photoActionLabel('Remove', p.added_by_name, i)}
                            onClick={(e) => deletePhoto(p.id, e.currentTarget)}
                          >
                            ×
                          </button>
                          {/* A photo the host added has no uploader to remove. */}
                          {p.byGuest && (
                            <button
                              type="button"
                              className="host-photos__ban"
                              aria-disabled={isBusy(`photo:${p.id}`) || undefined}
                              onClick={(e) =>
                                removeGuest(p.added_by_name ?? 'this guest', 'photo_id', p.id, `photo:${p.id}`, e.currentTarget)
                              }
                            >
                              Remove uploader…
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
            </div>
          </div>
        </div>

        {/* ---------- BRING-LIST ---------- */}
        <div {...panel('list')}>
          <div className="panel-head">
            <h2 ref={listHeading} tabIndex={-1}>Bring-list</h2>
            <p className="muted">
              {stillNeeded} of {items.length} still open
            </p>
          </div>
          <section className="card host-narrow">
            {addRow}
            {items.length === 0 ? (
              <p className="muted">No items on the bring-list yet.</p>
            ) : (
              <ul className="bringrows">
                {items.map((it) => {
                  const have = it.qty_needed - it.remaining
                  const ratio = it.qty_needed > 0 ? have / it.qty_needed : 1
                  const done = it.remaining <= 0
                  return (
                    <li key={it.id} className="bringrow" data-item-id={it.id}>
                      <IconPicker
                        size={36}
                        value={itemIcon(it)}
                        guess={guessItemIcon(it.name)}
                        onChange={(k) => setItemIcon(it.id, k)}
                        disabled={isBusy(`item:${it.id}`)}
                      />
                      <span className="bringrow__name">{it.name}</span>
                      <span className="bringrow__right">
                        {editingQty === it.id ? (
                          <form className="bringrow__qty" onSubmit={(e) => saveQty(e, it.id)}>
                            <input
                              className="input input--qty"
                              type="number"
                              name="qty_needed"
                              min={0}
                              defaultValue={it.qty_needed}
                              aria-label={`How many ${it.name} are needed`}
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') closeQty(it.id)
                              }}
                            />
                            {/* Blank = the amount stays as typed (any rule is cleared). */}
                            <label className="bringrow__rule">
                              1 for every
                              <input
                                className="input input--rule"
                                type="number"
                                name="per_guests"
                                min={1}
                                max={1000}
                                inputMode="numeric"
                                defaultValue=""
                                aria-label={`One for every how many guests (optional${it.perGuests ? `; was ${it.perGuests}, blank keeps the amount as typed` : ''})`}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') closeQty(it.id)
                                }}
                              />
                              guests
                              {it.perGuests ? <span className="optional">(was {it.perGuests})</span> : null}
                            </label>
                            <button
                              className="btn btn-primary btn-sm"
                              type="submit"
                              aria-disabled={isBusy(`item:${it.id}`) || undefined}
                            >
                              Save
                            </button>
                            <button className="link-btn" type="button" onClick={() => closeQty(it.id)}>
                              Cancel
                            </button>
                          </form>
                        ) : (
                          <>
                            {done ? (
                              <span className="bringrow__done">All sorted ✓</span>
                            ) : (
                              <span className="needbar__count">
                                {have} of {it.qty_needed} claimed
                              </span>
                            )}
                            <button
                              type="button"
                              className="link-btn bringrow__edit"
                              onClick={() => openQty(it.id)}
                              aria-disabled={isBusy(`item:${it.id}`) || undefined}
                              aria-label={`Change how many ${it.name} are needed (${it.qty_needed}${it.perGuests ? `, 1 for every ${it.perGuests} guests` : ''})`}
                            >
                              change
                            </button>
                          </>
                        )}
                        <button
                          className="link-btn bringrow__remove"
                          onClick={() => removeItem(it.id)}
                          disabled={isBusy(`item:${it.id}`)}
                          aria-label={`Remove ${it.name}`}
                        >
                          remove
                        </button>
                      </span>
                      <span className="needbar__track needbar__track--thin bringrow__bar" aria-hidden>
                        <span
                          className={`needbar__fill ${fillClassFor(ratio)}`}
                          style={{ width: `${Math.min(100, Math.round(ratio * 100))}%` }}
                        />
                      </span>
                      {it.claims.length > 0 && (
                        <span className="bringrow__who">
                          {it.claims.map((c) => `${c.guest_name} · ${c.qty}`).join(', ')}
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </div>

        {/* ---------- SETTINGS ---------- */}
        <div {...panel('settings')}>
          <div className={mobile ? 'card setlist' : 'host-cols'}>
            <div>
              <SettingSection mobile={mobile} open={openSetting === "details"} onToggle={toggleSetting} id="details" title="Party details">
                <form onSubmit={onSubmit('details', hostEditDetails, 'Details saved ✓')} className="form">
                  <label className="label">
                    Title
                    <input className="input" name="title" defaultValue={details.title} required maxLength={120} />
                  </label>
                  <label className="label">
                    Your name <span className="optional">(shown to guests)</span>
                    <input
                      className="input"
                      name="host_name"
                      defaultValue={details.host_name ?? ''}
                      maxLength={60}
                      autoComplete="given-name"
                      placeholder="e.g. Maya"
                    />
                  </label>
                  <div className="field-row">
                    <label className="label">
                      When
                      <input
                        ref={dateInputRef}
                        className="input"
                        type="datetime-local"
                        name="starts_at"
                        defaultValue={startsAtInput}
                      />
                    </label>
                    <label className="label">
                      Rough headcount
                      <input className="input" type="number" name="headcount_est" min={0} defaultValue={details.headcount_est ?? ''} />
                    </label>
                  </div>
                  {zone !== timeZone && <input type="hidden" name="time_zone" value={zone} />}
                  <TimeZoneField zone={zone} onChange={setZone} deviceZone={deviceZone} />
                  <label className="label">
                    Where
                    <input className="input" name="location_text" defaultValue={details.location_text ?? ''} maxLength={200} />
                  </label>
                  <label className="label">
                    Vibe
                    <input className="input" name="vibe" defaultValue={details.vibe ?? ''} maxLength={200} />
                  </label>
                  <button className="btn btn-primary" type="submit" disabled={isBusy('details')} style={{ marginTop: 14 }}>
                    Save details
                  </button>
                </form>
              </SettingSection>

              {mobile && (
                <SettingSection mobile={mobile} open={openSetting === "look"} onToggle={toggleSetting} id="look" title="Cover photo">
                  {lookBody()}
                </SettingSection>
              )}

              <SettingSection mobile={mobile} open={openSetting === "chipin"} onToggle={toggleSetting} id="chipin" title="Chipping in">
                <form onSubmit={onSubmit('chipin', hostSetPayment, 'Chipping-in details saved ✓')} className="form" noValidate>
                  <div className="field-row">
                    <label className="label">
                      Payment link <span className="optional">(optional)</span>
                      <input
                        className="input"
                        name="payment_url"
                        type="url"
                        inputMode="url"
                        autoCapitalize="off"
                        spellCheck={false}
                        autoComplete="off"
                        aria-describedby={paymentHintId}
                        defaultValue={details.payment_url ?? ''}
                        placeholder="https://monzo.me/…"
                      />
                    </label>
                    <label className="label">
                      What it cost <span className="optional">(optional)</span>
                      <input
                        className="input"
                        name="cost_total"
                        inputMode="decimal"
                        value={costText}
                        onChange={(e) => setCostText(e.target.value)}
                        placeholder="40"
                      />
                    </label>
                  </div>
                  <p className="hint" id={paymentHintId}>
                    https monzo.me, paypal.me or revolut.me links only. Leave it blank to remove.
                    We never handle the money.
                  </p>
                  {perPerson != null && (
                    <p className="hint">Guests currently see about {formatPence(perPerson)} each.</p>
                  )}
                  <button className="btn btn-ghost" type="submit" disabled={isBusy('chipin')} style={{ marginTop: 10 }}>
                    Save
                  </button>
                </form>
              </SettingSection>

              {mobile ? (
                <>
                  <div className="setrow">
                    <div className="setrow__head">
                      <span className="setrow__static">Show who&rsquo;s coming</span>
                      {privacySwitch}
                    </div>
                  </div>
                  <SettingSection mobile={mobile} open={openSetting === "poster"} onToggle={toggleSetting} id="poster" title="Invite poster">
                    <QrPoster slug={slug} hostToken={hostToken} url={guestUrl} title={details.title} variant="row" />
                  </SettingSection>
                  <div className="setrow">
                    <div className="setrow__head">
                      <a href={guestUrl} target="_blank" rel="noopener" className="setrow__static setrow__link">
                        Preview invite ↗
                      </a>
                    </div>
                  </div>
                  {accountCard && (
                    <SettingSection mobile={mobile} open={openSetting === "account"} onToggle={toggleSetting} id="account" title="Saved to your account">
                      {accountCard}
                    </SettingSection>
                  )}
                  {continues && (
                    <div className="setrow">
                      <div className="setrow__head">
                        <span className="setrow__static">Show the last party&rsquo;s guests where the next one is</span>
                        {showOnPrevSwitch}
                      </div>
                      <p className="hint setrow__hint">{showOnPrevSub}</p>
                    </div>
                  )}
                  {remindNextYear && (
                    <div className="setrow">
                      <div className="setrow__head">
                        <span className="setrow__static">Remind me next year</span>
                        {remindNextYear.canSet && remindSwitch}
                      </div>
                      <p className="hint setrow__hint">{remindSub}</p>
                    </div>
                  )}
                </>
              ) : (
                <section className="card">
                  <h2 className="card__title">Privacy</h2>
                  <div className="privacy-row">
                    <span>
                      <span className="privacy-row__label">Show who&rsquo;s coming</span>
                      <span className="privacy-row__sub">
                        {guestListOn
                          ? 'Guests can see the list and how many each is bringing.'
                          : 'Guests see the headcount only. You still see everyone.'}
                      </span>
                    </span>
                    {privacySwitch}
                  </div>
                  {accountCard && (
                    <div className="privacy-row privacy-row--account">
                      <span className="privacy-row__label">Saved to your account</span>
                      {accountCard}
                    </div>
                  )}
                  {continues && (
                    <div className="privacy-row">
                      <span>
                        <span className="privacy-row__label">Show the last party&rsquo;s guests where the next one is</span>
                        <span className="privacy-row__sub">{showOnPrevSub}</span>
                      </span>
                      {showOnPrevSwitch}
                    </div>
                  )}
                  {remindNextYear && (
                    <div className="privacy-row">
                      <span>
                        <span className="privacy-row__label">Remind me next year</span>
                        <span className="privacy-row__sub">{remindSub}</span>
                      </span>
                      {remindNextYear.canSet && remindSwitch}
                    </div>
                  )}
                </section>
              )}
            </div>

            {!mobile && (
              <div>
                <section className="card">
                  <h2 className="card__title">Cover photo</h2>
                  {lookBody()}
                </section>

                <section className="card">
                  <h2 className="card__title">Invite poster</h2>
                  <QrPoster slug={slug} hostToken={hostToken} url={guestUrl} title={details.title} variant="row" />
                </section>

                <section className="card warn">
                  <h2 className="card__title">Delete this party</h2>
                  {deleteConfirm}
                </section>
              </div>
            )}
          </div>

          {mobile && (
            <div className="setlist__foot">
              <InstallPrompt variant="note" />
              {showDelete ? (
                <section className="card warn">
                  <h2 className="card__title">Delete this party</h2>
                  {deleteConfirm}
                </section>
              ) : (
                <button type="button" className="link-btn link-btn--pop" onClick={() => setShowDelete(true)}>
                  Delete this party…
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <Toast
        status={msg}
        error={err}
        onCloseStatus={() => setMsg(null)}
        onCloseError={() => setErr(null)}
        onHoldChange={removals.onHoldChange}
        onFocusLost={() => (mobile ? barRefs : railRefs).current[tab]?.focus()}
      />
    </div>
  )

  // Cover photo. A function (not a component) so the cover form ref stays in
  // this closure.
  function lookBody() {
    return (
      <>
        <form ref={coverFormRef} onSubmit={submitCover} className="cover-edit">
          {details.cover_image_url ? (
            <img
              className="cover-preview cover-edit__img"
              {...coverImgProps(details.cover_image_url, 'hostPreview')}
              alt="Current cover"
            />
          ) : (
            <div className="cover-preview cover-edit__img cover-edit__img--empty" aria-hidden />
          )}
          <span className="cover-edit__pills">
            <label className="btn btn-sm cover-edit__pill">
              {details.cover_image_url ? 'Change photo' : 'Add a photo'}
              <input
                type="file"
                name="cover"
                accept="image/*"
                className="sr-only"
                aria-label="Cover photo"
                disabled={isBusy('cover')}
                onChange={(e) => {
                  if (e.currentTarget.files?.length) coverFormRef.current?.requestSubmit()
                }}
              />
            </label>
            {details.cover_image_url && (
              <button className="btn btn-sm cover-edit__pill" type="button" onClick={removeCover} disabled={isBusy('cover')}>
                Remove
              </button>
            )}
          </span>
        </form>
        <p className="hint">JPEG, PNG or WebP. Big photos are resized for you. Shown across the top of your invite.</p>

      </>
    )
  }
}
