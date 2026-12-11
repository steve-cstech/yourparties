import 'server-only'
import { createHash, timingSafeEqual } from 'node:crypto'
import { supabaseServer } from './supabase-server'
import { getSignedInHost } from './host-session'
import { getGuestToken, getHostCookie } from './identity'
import { reportError } from './monitoring'
import { isFriendly } from './content-filter'
import type { SignedInHost } from './host-auth'
import type { DietaryKey } from './dietary'
import { isPartyOver, partyOverAt } from './datetime'
import { isDemoSlug } from './demo'
import { MAX_ITEMS_PER_PARTY } from './validation'
import {
  dateVoteGuestView,
  dateVoteHostView,
  type DateOptionRow,
  type DateVoteGuestView,
  type DateVoteRow,
  type HostDateVoteView,
} from './date-vote'
import {
  PARTY_PUBLIC_COLUMNS,
  type TemplateKey,
  type PartyPublic,
  type PartyRow,
  type ItemRow,
  type ClaimRow,
  type RsvpRow,
  type SongRow,
  type PhotoRow,
  type ItemView,
  type HostItemView,
  type HostRsvpView,
  type HostSongView,
  type RsvpView,
  type SongView,
  type PhotoView,
  type HostPhotoView,
  type EmailStatus,
  type NextPartyView,
  type PartyDefaults,
  type PassOnGuestView,
} from './types'

// A read the guest page needs failed (a database hiccup), as opposed to a party
// that isn't there. Thrown by loadGuestData so the page's error boundary offers a
// retry instead of a 404 or a page with its lists silently empty. The message
// carries no database detail; the cause goes to monitoring.
export class PartyReadError extends Error {
  constructor(what: string) {
    super(`Couldn't read the party (${what})`)
    this.name = 'PartyReadError'
  }
}

// A failed read is tried once more after a short pause before it counts: the
// guest page refreshes every 4s, and throwing on a single blip would swap the page
// for the error boundary and lose what the guest was typing. Takes the query as a
// function, since each call must build (and so send) the request again.
const READ_RETRY_MS = 250
async function readOnceMore<T extends { error: unknown }>(query: () => PromiseLike<T>): Promise<T> {
  const first = await query()
  if (!first.error) return first
  await new Promise((resolve) => setTimeout(resolve, READ_RETRY_MS))
  return query()
}

function partyReadFailed(what: string, err: unknown): PartyReadError {
  reportError('parties', `${what} read failed`, { err, throttle: `parties:read:${what}` })
  return new PartyReadError(what)
}

// The slug lookups that tell "no such party" (null) from "the read failed"
// (throws PartyReadError). The public wrappers below read both as null for their
// many callers; the guest page and the guest write choke point need the difference.
export async function lookupPartyIdBySlug(slug: string): Promise<string | null> {
  const { data, error } = await readOnceMore(() =>
    supabaseServer().from('parties').select('id').eq('guest_slug', slug).maybeSingle(),
  )
  if (error) throw partyReadFailed('party id', error)
  return (data?.id as string | undefined) ?? null
}

export async function lookupPartyPublic(slug: string): Promise<PartyPublic | null> {
  const { data, error } = await readOnceMore(() =>
    supabaseServer()
      .from('parties')
      .select(PARTY_PUBLIC_COLUMNS) // explicit guest-safe allow-list, never select *
      .eq('guest_slug', slug)
      .maybeSingle(),
  )
  if (error) throw partyReadFailed('party', error)
  return (data as PartyPublic | null) ?? null
}

// Re-derive party_id from the slug (the load-bearing invariant) — never trust a
// client-supplied party_id. Null for no party AND for a failed read.
export async function resolvePartyIdBySlug(slug: string): Promise<string | null> {
  return lookupPartyIdBySlug(slug).catch(() => null)
}

// Null for no party AND for a failed read (the landing page, OG image, calendar
// file, reports and the agent API all treat both as "nothing to show").
export async function getPartyPublic(slug: string): Promise<PartyPublic | null> {
  return lookupPartyPublic(slug).catch(() => null)
}

// "Find the date": does this party's date wait on its guests' vote? True only for a
// party with no date that offered dates to vote on (the guest page, the share
// preview and the OG card then say "Date to be decided"). Scoped by the derived
// party id. Never throws: a query error reads as no vote, which shows no date line.
export async function awaitingDateVote(party: { id: string; starts_at: string | null }): Promise<boolean> {
  if (party.starts_at) return false
  const { count, error } = await supabaseServer()
    .from('date_options')
    .select('id', { count: 'exact', head: true })
    .eq('party_id', party.id)
  if (error) return false
  return (count ?? 0) > 0
}

// Live "Going" headcount = SUM(party_size) over status='yes' RSVPs, scoped by the
// derived party_id. Lightweight (no items/claims/songs load) for the OG card, which
// only needs the number. Never throws — a query error just yields 0.
export async function countAttending(partyId: string): Promise<number> {
  const sb = supabaseServer()
  const { data } = await sb
    .from('rsvps')
    .select('party_size')
    .eq('party_id', partyId)
    .eq('status', 'yes')
  if (!data) return 0
  return (data as { party_size: number | null }[]).reduce((s, r) => s + (r.party_size ?? 0), 0)
}

// For callers that hold only the token (no slug to verify against). An equality
// lookup, not constant-time: with 256 random bits, timing gives an attacker nothing.
// Where the slug is known, use verifyHostBySlug.
export async function getPartyByHostToken(hostToken: string): Promise<PartyRow | null> {
  const sb = supabaseServer()
  const { data } = await sb.from('parties').select('*').eq('host_token', hostToken).maybeSingle()
  return (data as PartyRow | null) ?? null
}

export async function getPartyById(id: string): Promise<PartyRow | null> {
  const sb = supabaseServer()
  const { data } = await sb.from('parties').select('*').eq('id', id).maybeSingle()
  return (data as PartyRow | null) ?? null
}

// Constant-time host verification. Hashing both inputs to a fixed length avoids
// leaking the token length and avoids timingSafeEqual throwing on length mismatch.
// Does this request hold a VALID host cookie for the party? The cookie's value is
// the host token (identity.ts), so it is checked against the stored one, constant-
// time — a forged cookie must not drop its holder from the guest funnel or hand
// them the remix prefill. No cookie means no database read, so ordinary guests
// cost nothing here. The token is never returned.
export async function holdsHostCookie(partyId: string): Promise<boolean> {
  const cookie = await getHostCookie(partyId)
  if (!cookie) return false
  const { data, error } = await supabaseServer().from('parties').select('host_token').eq('id', partyId).maybeSingle()
  // Fails open (the holder counts as a guest for this request), but visibly: an
  // outage here would quietly pollute the funnel with the hosts' own actions.
  if (error) reportError('parties', 'host cookie check failed', { err: error, throttle: 'parties:host-cookie' })
  const stored = (data?.host_token as string | undefined) ?? ''
  return stored !== '' && constantTimeEqual(cookie, stored)
}

export function constantTimeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb)
}

export async function verifyHostBySlug(slug: string, hostToken: string): Promise<PartyRow | null> {
  const sb = supabaseServer()
  const { data } = await sb.from('parties').select('*').eq('guest_slug', slug).maybeSingle()
  const row = (data as PartyRow | null) ?? null
  if (!row) return null
  if (!hostToken || !constantTimeEqual(row.host_token, hostToken)) return null
  return row
}

// The party row IF this account owns it, else null. The session-side host
// capability: ownership is decided from the row, never from client input.
export async function getOwnedPartyBySlug(slug: string, hostId: string): Promise<PartyRow | null> {
  const sb = supabaseServer()
  const { data } = await sb.from('parties').select('*').eq('guest_slug', slug).maybeSingle()
  const row = (data as PartyRow | null) ?? null
  return row && row.owner_id === hostId ? row : null
}

// A remix source (/create?from=slug). owner_id is selected only so isOriginHost can
// run; this never goes to the client — /create passes on the fields it prefills.
export interface RemixOrigin {
  id: string
  owner_id: string | null
  template_key: TemplateKey | null
  title: string
  location_text: string | null
  // The host's typed name, given back only to the origin's own host (remixDefaults).
  host_name: string | null
  vibe: string | null
  headcount_est: number | null
  // "Your turn next": when the host passed it on (null = not), and when it started,
  // which together decide whether a via=pass_on pickup is honoured (passOnHonoured).
  starts_at: string | null
  pass_on_at: string | null
}

export async function getRemixOrigin(slug: string): Promise<RemixOrigin | null> {
  const { data } = await supabaseServer()
    .from('parties')
    .select('id, owner_id, template_key, title, location_text, host_name, vibe, headcount_est, starts_at, pass_on_at')
    .eq('guest_slug', slug)
    .maybeSingle()
  return (data as RemixOrigin | null) ?? null
}

// Is this visitor the origin party's own host? The signed-in owner, or whoever holds
// the origin's host capability: the host cookie on the web, a verified host link in
// the app's X-Host-Token header (appIsOriginHost in app-api.ts). createParty uses it
// to withhold attribution, /create to prefill the title and place, so the two can't
// disagree about whose remix it is. Every hold that excludes a visitor from the guest
// funnel (guestFunnelCounts) must also make them the origin's host here, so the
// numerator's exclusions always cover the denominator's; test/unit/funnel.test.ts
// pins that.
export function isOriginHostFor(
  origin: { id: string; owner_id: string | null },
  signedInHost: SignedInHost | null,
  holdsHostCapability: boolean,
): boolean {
  if (holdsHostCapability) return true
  return !!signedInHost && origin.owner_id === signedInHost.id
}

// The web adapter: the hold is a valid host cookie for the origin.
export async function isOriginHost(
  origin: { id: string; owner_id: string | null },
  signedInHost: SignedInHost | null,
): Promise<boolean> {
  return isOriginHostFor(origin, signedInHost, await holdsHostCookie(origin.id))
}

// "Your turn next": is a via=pass_on pickup of this origin honoured? Only while the
// host has passed it on, once the party is over (the recap rule, isPartyOver), never
// for the demo, never for the origin's own host (isOriginHostFor) — the host picking
// up their own party is "Host this again", not a hand-on — and only for one of the
// party's guests (`heldGuestRsvp`, from guestReplyBeforeEnd): the guest link is public and
// shareable, and an honoured pickup's title and host name appear on the old party's
// page, so a stranger holding only the link must not be able to put text there. A
// pickup that isn't honoured is read as an ordinary remix (createParty drops the via;
// the party is still created). Pure: the action resolves the inputs.
export function passOnHonoured(
  origin: { starts_at: string | null; pass_on_at: string | null },
  opts: { fromDemo: boolean; originHost: boolean; heldGuestRsvp: boolean; now?: Date },
): boolean {
  if (!origin.pass_on_at || opts.fromDemo || opts.originHost || !opts.heldGuestRsvp) return false
  return isPartyOver(origin.starts_at, opts.now)
}

// The `heldGuestRsvp` input: the creator's guest cookie for the ORIGIN party (a
// well-formed token, getGuestToken) has an RSVP on that party, sent BEFORE the party
// was over (partyOverAt). Any reply counts, 'no' included: a guest who couldn't make it
// may still host the next one; what matters is that they were invited and answered.
// The time matters because replies stay open after the party and the guest link is
// public: anyone holding it can open the page (a cookie) and tap "Can't go", and the
// "Pass it on" message itself spreads the link after the party. A reply from before
// the end was on the host's guest list while it mattered. A guest who changes their
// reply later keeps theirs (the upsert leaves created_at alone).
// Returns that RSVP's id (the per-guest link budget's key), or null. Fails closed
// (null) on a lookup error or an undated party: the pickup is then an ordinary remix.
export async function guestReplyBeforeEnd(
  origin: { id: string; starts_at: string | null },
  guestToken: string | null,
): Promise<string | null> {
  const over = partyOverAt(origin.starts_at)
  if (!guestToken || !over) return null
  const { data, error } = await supabaseServer()
    .from('rsvps')
    .select('id')
    .eq('party_id', origin.id)
    .eq('guest_token', guestToken)
    .lt('created_at', over.toISOString())
    .limit(1)
  if (error) {
    reportError('parties', 'pass-on rsvp lookup failed', { err: error, throttle: 'parties:pass-on-rsvp' })
    return null
  }
  return ((data ?? [])[0]?.id as string | undefined) ?? null
}

// At most this many pickups of one party are LINKED to it a day (`pass-on:<partyId>`),
// and at most PASS_ON_LINKS_PER_GUEST_PER_DAY of them from one guest's reply
// (`pass-on:<partyId>:<rsvpId>`, checked first, so a guest refused there spends none of
// the party's budget). Both are spent only by a pickup passOnHonoured accepts with
// friendly text (pickupTextFriendly). Beyond them the party is still created, unlinked.
export const PASS_ON_LINKS_PER_DAY = 5
export const PASS_ON_LINKS_PER_GUEST_PER_DAY = 1
export const PASS_ON_LINK_WINDOW_MS = 24 * 3600e3

// A pickup's title and host name appear on the old party's page, so a linked one must
// pass the guest-text filter. One that doesn't is created unlinked, never taking a
// place among getNextParty's candidates.
export function pickupTextFriendly(title: string, hostName: string | null | undefined): boolean {
  return isFriendly(title) && isFriendly(hostName ?? '')
}

// What /create is prefilled with from a remix source. Everyone gets the kind (and the
// vibe and rough headcount); a pass-on pickup also gets the party's name, since it is
// the same party carried on; only the origin's own host gets the place back. Never
// the guest list or anyone's email: those aren't in the source at all.
export function remixDefaults(
  origin: Pick<RemixOrigin, 'title' | 'template_key' | 'location_text' | 'host_name' | 'vibe' | 'headcount_est'>,
  opts: { originHost: boolean; passOn: boolean },
): PartyDefaults {
  // The vibe and headcount describe that party's crowd, so only its own host
  // and the guest carrying it on get them back; a stranger starting their own
  // takes the kind (and with it the bring list) and nothing else.
  const sameParty = opts.originHost || opts.passOn
  const defaults: PartyDefaults = {
    vibe: sameParty ? origin.vibe : null,
    headcount_est: sameParty ? origin.headcount_est : null,
    template_key: origin.template_key,
  }
  if (opts.originHost || opts.passOn) defaults.title = origin.title
  if (opts.originHost) defaults.location_text = origin.location_text
  // Their own name, hosting again. Never a pickup's: that's someone else hosting.
  if (opts.originHost && origin.host_name) defaults.host_name = origin.host_name
  return defaults
}

// What /create offers a visitor arriving from a party (?from=<slug>&via=…): the
// prefill (remixDefaults), the `via` the form posts back, and, for a pass-on pickup,
// the old party's title for "Picking up from …". The pickup is offered only when it
// looks honoured — every passOnHonoured input as createParty reads it — so a stranger
// holding only the link, or the origin's own host, gets the ordinary remix form (and
// no via=pass_on). The rest (friendly text, the daily link budgets) is the action's
// to decide, so the form never promises the link. Read-only: nothing is spent.
export interface CreatePrefill {
  defaults: PartyDefaults | undefined
  via: 'host_again' | 'pass_on' | undefined
  passOn: { originTitle: string } | null
  // The bring list the new party starts with when it keeps the origin's kind
  // (insertParty copies the origin's items then): the origin's title and the
  // first few item names, for /create's "Starting with the bring list from …"
  // row. Null when the origin has no kind or no items (the starter tiles show).
  startingList: StartingList | null
}

export interface StartingList {
  originTitle: string
  names: string[]
  more: number
}

const STARTING_LIST_NAMES = 3

// Item names only — the guest page shows them to anyone holding the link.
async function startingListFor(origin: RemixOrigin): Promise<StartingList | null> {
  if (!origin.template_key) return null
  const { data, error } = await supabaseServer()
    .from('items')
    .select('name')
    .eq('party_id', origin.id)
    .order('sort', { ascending: true })
    .limit(MAX_ITEMS_PER_PARTY)
  if (error) {
    reportError('parties', 'starting list lookup failed', { err: error, throttle: 'parties:starting-list' })
    return null
  }
  const names = (data ?? []).map((r) => r.name as string)
  if (names.length === 0) return null
  return {
    originTitle: origin.title,
    names: names.slice(0, STARTING_LIST_NAMES),
    more: Math.max(0, names.length - STARTING_LIST_NAMES),
  }
}
export async function createPrefill(
  from: string | undefined,
  via: string | undefined,
  signedInHost: SignedInHost | null,
): Promise<CreatePrefill> {
  const hostAgain = via === 'host_again' ? ('host_again' as const) : undefined
  const origin = typeof from === 'string' && from ? await getRemixOrigin(from) : null
  if (typeof from !== 'string' || !origin) return { defaults: undefined, via: hostAgain, passOn: null, startingList: null }
  const originHost = await isOriginHost(origin, signedInHost)
  let passOn = false
  if (via === 'pass_on' && !originHost) {
    const replyId = await guestReplyBeforeEnd(origin, await getGuestToken(from))
    passOn = passOnHonoured(origin, { fromDemo: isDemoSlug(from), originHost, heldGuestRsvp: replyId !== null })
  }
  return {
    defaults: remixDefaults(origin, { originHost, passOn }),
    via: passOn ? 'pass_on' : hostAgain,
    passOn: passOn ? { originTitle: origin.title } : null,
    startingList: await startingListFor(origin),
  }
}

// The party that carries this one on, for the old party's page ("Sam is hosting the
// next one"): the earliest party picked up from it whose host left "show the last
// party's guests" ticked. Only its title, host name, slug and date — never a token,
// never its place (its own page shows that). Its title and host name were written by
// whoever picked it up, and they appear under the old host's party, so they must pass
// the guest-text filter (isFriendly) too: one that doesn't is skipped, not shown. A
// pickup is linked only with friendly text, but its host can rename it afterwards, so
// the read goes on past a page of refused ones (up to NEXT_PARTY_MAX_SCAN rows; links
// are capped per day, so that many refused ones take weeks of deliberate effort).
// Null when there is none, or on error (the link is a nicety; the page must still
// render).
const NEXT_PARTY_PAGE = 10
const NEXT_PARTY_MAX_SCAN = 100
export async function getNextParty(partyId: string): Promise<NextPartyView | null> {
  for (let from = 0; from < NEXT_PARTY_MAX_SCAN; from += NEXT_PARTY_PAGE) {
    const { data, error } = await supabaseServer()
      .from('parties')
      .select('title, host_name, guest_slug, starts_at, time_zone')
      .eq('continues_party_id', partyId)
      .eq('show_on_previous', true)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + NEXT_PARTY_PAGE - 1)
    if (error) {
      reportError('parties', 'next party lookup failed', { err: error, throttle: 'parties:next-party' })
      return null
    }
    const rows = data ?? []
    const shown = rows.find((p) => pickupTextFriendly(p.title as string, p.host_name as string | null))
    if (shown) {
      return {
        title: shown.title as string,
        hostName: (shown.host_name as string | null) ?? null,
        slug: shown.guest_slug as string,
        startsAt: (shown.starts_at as string | null) ?? null,
        timeZone: (shown.time_zone as string | null) ?? null,
      }
    }
    if (rows.length < NEXT_PARTY_PAGE) return null
  }
  return null
}

// The guest page's "[Host] is passing it on" state: null until the host passes it
// on; `active` once a pickup would be honoured for a guest (over, not the demo).
function passOnGuestView(slug: string, party: PartyPublic): PassOnGuestView | null {
  if (!party.pass_on_at) return null
  return {
    active: !isDemoSlug(slug) && isPartyOver(party.starts_at),
    hostName: party.host_name,
  }
}

// The owner's "remind me next year" opt-in. Ownership and a start date are part of
// the WHERE, so a host link without the owner's session, another account, or an
// undated party all match nothing. Returns whether a row was updated.
export async function setRemindNextYear(partyId: string, ownerId: string, on: boolean): Promise<boolean> {
  const { data, error } = await supabaseServer()
    .from('parties')
    .update({ remind_next_year: on })
    .eq('id', partyId)
    .eq('owner_id', ownerId)
    .not('starts_at', 'is', null)
    .select('id')
  return !error && (data?.length ?? 0) === 1
}

// The host capability rule, in one place: re-derive the party server-side — never
// trust a client-supplied party_id. It accepts either capability:
//   1. the host link (slug + host token), or
//   2. the signed-in owner's session, when no host link is sent.
// It reads no request state, so each door has a thin adapter that supplies the
// inputs: hostGuard (below) from the form and the cookies, appHostGuard
// (src/lib/app-api.ts) from the app's headers. It lives here in lib, NOT in a
// 'use server' file: every export of a server-action module becomes a POST-able
// action, and this rule must not become a public host-token verification oracle.
export type HostGuard =
  | { ok: true; slug: string; hostToken: string; partyId: string }
  | { ok: false; error: string }

export async function resolveHostCapability(input: {
  slug: string
  hostToken: string
  sessionHost: SignedInHost | null
}): Promise<HostGuard> {
  const { slug, hostToken, sessionHost } = input
  if (!slug) return { ok: false, error: 'forbidden' }
  // Host link present: it alone is the capability (constant-time verified), and
  // it decides. An invalid link is never rescued by a session, so a caller can't
  // probe one party's slug with another party's token.
  if (hostToken) {
    const party = await verifyHostBySlug(slug, hostToken)
    return party
      ? { ok: true, slug, hostToken, partyId: party.id }
      : { ok: false, error: 'forbidden' }
  }
  // No host link: the signed-in owner's session is the capability. Scoped
  // strictly to parties this account owns — never another host's, never an
  // unowned one (claiming still requires the link). The durable fix for lost
  // host links: manage from My parties without ever holding the link.
  const owned = sessionHost ? await getOwnedPartyBySlug(slug, sessionHost.id) : null
  return owned ? { ok: true, slug, hostToken: '', partyId: owned.id } : { ok: false, error: 'forbidden' }
}

// The Server Action adapter. host.ts, spotify.ts and account.ts all funnel through
// it. The session is only looked up when no link is sent, since a link decides alone.
export async function hostGuard(fd: FormData): Promise<HostGuard> {
  const slug = fd.get('slug')?.toString() ?? ''
  const hostToken = fd.get('host_token')?.toString() ?? ''
  const sessionHost = slug && !hostToken ? await getSignedInHost() : null
  return resolveHostCapability({ slug, hostToken, sessionHost })
}

// Photo wall for the recap. Scoped by the derived party_id; mapped to client-safe
// views (raw guest tokens never cross to the client — only a `mine` boolean).
async function photoRows(partyId: string): Promise<PhotoRow[]> {
  const { data } = await supabaseServer()
    .from('photos')
    .select('*')
    .eq('party_id', partyId)
    .order('created_at', { ascending: false })
  return (data ?? []) as PhotoRow[]
}

export async function getPhotos(partyId: string, myToken: string | null): Promise<PhotoView[]> {
  const rows = await photoRows(partyId)
  return rows.map((p) => ({
    id: p.id,
    image_url: p.image_url,
    added_by_name: p.added_by_name,
    mine: !!myToken && !!p.guest_token && p.guest_token === myToken,
  }))
}

// The host dashboard's photos: `byGuest` says whether a guest uploaded it (a row with
// a guest token), so "Remove uploader" is offered only where there is one. `mine` is
// meaningless for the host and always false. Never the token itself.
export async function getHostPhotos(partyId: string): Promise<HostPhotoView[]> {
  const rows = await photoRows(partyId)
  return rows.map((p) => ({
    id: p.id,
    image_url: p.image_url,
    added_by_name: p.added_by_name,
    mine: false,
    byGuest: p.guest_token !== null,
  }))
}

function myReminderEmailStatus(rsvps: RsvpRow[], myToken: string | null): EmailStatus {
  const mine = myToken ? rsvps.find((r) => r.guest_token === myToken) : undefined
  if (!mine?.reminder_email) return 'none'
  return mine.reminder_email_confirmed_at ? 'confirmed' : 'pending'
}

export interface GuestData {
  party: PartyPublic
  items: ItemView[]
  rsvps: RsvpView[]
  myRsvp: RsvpView | null
  // The viewer's own reminder address: whether it's confirmed. Never the address
  // itself, nor its token.
  reminderEmailStatus: EmailStatus
  // The viewer's OWN food needs, so the reply form shows their ticks. Never anyone
  // else's: other guests' needs are host-only (HostRsvpView.dietary).
  myDietary?: DietaryKey[]
  songs: SongView[]
  // "Your turn next" (optional, for the guest page): whether the host has passed the
  // party on, and the next party this one links to, if its host agreed.
  passOn?: PassOnGuestView | null
  nextParty?: NextPartyView | null
  // "Find the date" (optional): the vote on the offered dates, with the viewer's ticks;
  // null for a party that never offered any. Voters' names are dropped when the host
  // hides the guest list (counts stay).
  dateVote?: DateVoteGuestView | null
}

// The host dashboard's shape of the same data: guest rows carry an opaque guestKey,
// and the date vote names every voter (with the vote's id, a removeGuest handle).
export type HostGuestData = Omit<GuestData, 'items' | 'rsvps' | 'songs' | 'dateVote'> & {
  items: HostItemView[]
  rsvps: HostRsvpView[]
  songs: HostSongView[]
  dateVote?: HostDateVoteView | null
}

// Load everything the guest page renders, mapped to client-safe view models
// (null when the party isn't there; PartyReadError when a read fails)
// (tokens stay server-side; only a `mine` boolean crosses to the client). The host
// dashboard passes `keyFor`, and each guest row then carries keyFor(guest_token)
// — an opaque key, never the token — from this one read of the tables.
export async function loadGuestData(slug: string, myToken: string | null): Promise<{ partyId: string; data: GuestData } | null>
export async function loadGuestData(
  slug: string,
  myToken: string | null,
  keyFor: (guestToken: string) => string,
): Promise<{ partyId: string; data: HostGuestData } | null>
export async function loadGuestData(
  slug: string,
  myToken: string | null,
  keyFor?: (guestToken: string) => string,
): Promise<{ partyId: string; data: GuestData | HostGuestData } | null> {
  const sb = supabaseServer()
  // Null only for a party that isn't there; a read that fails twice (readOnceMore)
  // throws PartyReadError (an empty list from a failed read would show guests a
  // bring list with nothing on it, or let them claim what's already taken).
  const party = await lookupPartyPublic(slug)
  if (!party) return null
  const partyId = party.id

  const [itemsRes, claimsRes, rsvpsRes, songsRes, nextParty, optionsRes, votesRes] = await Promise.all([
    readOnceMore(() => sb.from('items').select('*').eq('party_id', partyId).order('sort', { ascending: true })),
    readOnceMore(() => sb.from('claims').select('*').eq('party_id', partyId)),
    readOnceMore(() => sb.from('rsvps').select('*').eq('party_id', partyId).order('updated_at', { ascending: true })),
    readOnceMore(() => sb.from('songs').select('*').eq('party_id', partyId).order('created_at', { ascending: true })),
    getNextParty(partyId),
    readOnceMore(() => sb.from('date_options').select('id, starts_at').eq('party_id', partyId)),
    readOnceMore(() =>
      sb
        .from('date_votes')
        .select('id, option_id, guest_token, guest_name')
        .eq('party_id', partyId)
        .order('created_at', { ascending: true }),
    ),
  ])

  for (const [what, res] of [
    ['items', itemsRes],
    ['claims', claimsRes],
    ['rsvps', rsvpsRes],
    ['songs', songsRes],
    ['date options', optionsRes],
    ['date votes', votesRes],
  ] as const) {
    if (res.error) throw partyReadFailed(what, res.error)
  }

  const items = (itemsRes.data ?? []) as ItemRow[]
  const claims = (claimsRes.data ?? []) as ClaimRow[]
  const rsvps = (rsvpsRes.data ?? []) as RsvpRow[]
  const songs = (songsRes.data ?? []) as SongRow[]
  const dateOptions = (optionsRes.data ?? []) as DateOptionRow[]
  const dateVotes = (votesRes.data ?? []) as DateVoteRow[]

  const keyed = (token: string | null) => (keyFor ? { guestKey: token ? keyFor(token) : null } : {})
  const itemViews = items.map((it) => {
    const mine = claims.filter((c) => c.item_id === it.id)
    const claimed = mine.reduce((s, c) => s + c.qty, 0)
    return {
      id: it.id,
      name: it.name,
      qty_needed: it.qty_needed,
      remaining: Math.max(0, it.qty_needed - claimed),
      icon: it.icon ?? null,
      perGuests: it.per_guests ?? null,
      ...(keyFor ? { covers: it.covers ?? null } : {}),
      claims: mine
        .toSorted((a, b) => a.created_at.localeCompare(b.created_at))
        .map((c) => ({
          id: c.id,
          guest_name: c.guest_name,
          qty: c.qty,
          mine: !!myToken && c.guest_token === myToken,
          ...keyed(c.guest_token),
        })),
    }
  })

  const rsvpViews = rsvps.map((r) => ({
    id: r.id,
    guest_name: r.guest_name,
    status: r.status,
    party_size: r.party_size,
    mine: !!myToken && r.guest_token === myToken,
    ...keyed(r.guest_token),
    // Host-only: a guest's food needs reach the host's rows and nobody else's.
    ...(keyFor ? { dietary: r.dietary ?? [] } : {}),
  }))

  const songViews = songs.map((s) => ({
    id: s.id,
    title: s.title,
    artist: s.artist,
    added_by_name: s.added_by_name,
    mine: !!myToken && !!s.guest_token && s.guest_token === myToken,
    ...keyed(s.guest_token),
  }))

  const data = {
    party,
    items: itemViews,
    rsvps: rsvpViews,
    myRsvp: rsvpViews.find((r) => r.mine) ?? null,
    reminderEmailStatus: myReminderEmailStatus(rsvps, myToken),
    myDietary: (myToken ? rsvps.find((r) => r.guest_token === myToken)?.dietary : undefined) ?? [],
    songs: songViews,
    passOn: passOnGuestView(slug, party),
    nextParty,
  }
  // The date vote, mapped here from the one read: the host's names every voter with
  // an opaque guestKey; a guest's carries only `mine` and hides names per the host's
  // guest-list switch.
  if (keyFor) {
    const dateVote = dateVoteHostView(party.starts_at, dateOptions, dateVotes, keyFor, new Date(), party.time_zone)
    // The rows above carry guestKey in this branch (keyed); the overloads say so.
    return { partyId, data: { ...data, dateVote } as HostGuestData }
  }
  const dateVote = dateVoteGuestView(
    { startsAt: party.starts_at, guestListVisible: party.guest_list_visible },
    dateOptions,
    dateVotes,
    myToken,
    new Date(),
    party.time_zone,
  )
  return { partyId, data: { ...data, dateVote } }
}
