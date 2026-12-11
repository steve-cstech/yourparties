// Shared types. DB row shapes + client-safe view models.
// IMPORTANT: never pass *Row types containing guest_token / host_token to client
// components. Map to the *View shapes (which carry only a `mine` boolean) first.

import type { DietaryKey } from './dietary'
import type { HostDateVoteView } from './date-vote'
import type { EnoughView } from './enough-view'
import type { FoodNeedsView } from './food-needs'
import type { ItemIconKey } from './item-icons'

// Mirror of the DB CHECK in 0012_guest_experience.sql (and TEMPLATE_KEYS in
// src/lib/validation.ts). Each key except 'custom' has a bring-list seed in
// src/lib/templates.ts.
export type TemplateKey =
  | 'bbq'
  | 'birthday'
  | 'bring_a_dish'
  | 'house_party'
  | 'dinner_party'
  | 'games_night'
  | 'kids_party'
  | 'leaving_do'
  | 'hen_stag'
  | 'christmas_do'
  | 'bonfire_night'
  | 'custom'
export type RsvpStatus = 'yes' | 'no' | 'maybe'

export interface PartyRow {
  id: string
  created_at: string
  guest_slug: string
  host_token: string
  title: string
  // The host's display name (0022). Null = derive it from the title.
  host_name: string | null
  starts_at: string | null
  // The zone starts_at is read and shown in (0042); null = Europe/London.
  time_zone: string | null
  location_text: string | null
  headcount_est: number | null
  vibe: string | null
  template_key: TemplateKey | null
  payment_url: string | null
  // Chip-in total the host set, in integer pence (money is never a float here).
  // Only used to suggest an amount per person on the guest page.
  cost_total_pence: number | null
  // Whether the guest page lists who's coming. Social proof by default; a host
  // can turn it off for a private/kids party.
  guest_list_visible: boolean
  cover_image_url: string | null
  origin_party_id: string | null
  origin_guest_token: string | null
  // Spotify export (nullable; set once a playlist is created/synced). These are
  // the ONLY durable state the export persists — no OAuth tokens are stored.
  spotify_playlist_id: string | null
  spotify_playlist_url: string | null
  spotify_synced_at: string | null
  // Optional host account (0011_host_accounts.sql). Null until saved to an email.
  owner_id: string | null
  // The owner's opt-in to a host-again email 335 days after starts_at (0023). Only
  // the signed-in owner can set it; see setRemindNextYear in parties.ts.
  remind_next_year: boolean
  // "Your turn next" (0040). pass_on_at: when the host passed it on (null = not).
  // continues_party_id: the party this one was picked up from; show_on_previous: this
  // host's consent for that party's page to link here.
  pass_on_at: string | null
  continues_party_id: string | null
  show_on_previous: boolean
}

// Host-only view of whether a party is saved to an account. Rendered on host
// surfaces (created page, host dashboard) — never on guest pages.
export type AccountState =
  | { kind: 'anon' }
  | { kind: 'signed-in'; email: string }
  | { kind: 'owned'; email: string }
  // Saved to an account, but nobody is signed in on this browser (often the owner).
  | { kind: 'saved-signed-out' }
  // Saved to a different account than the signed-in one.
  | { kind: 'owned-by-other' }

// Guest-safe subset — the ONLY columns a guest page may select.
export interface PartyPublic {
  id: string
  title: string
  host_name: string | null // shown to guests by design
  starts_at: string | null
  location_text: string | null
  headcount_est: number | null
  vibe: string | null
  template_key: TemplateKey | null
  payment_url: string | null
  cost_total_pence: number | null
  guest_list_visible: boolean
  cover_image_url: string | null
  // The exported Spotify playlist's public URL (never the id or any token): the
  // recap links to it. Null until the host exports.
  spotify_playlist_url: string | null
  // When the host passed the party on ("Your turn next", 0040); null = not.
  pass_on_at: string | null
  // The zone starts_at and the date options are read and shown in (0042); null = Europe/London.
  time_zone: string | null
}

export const PARTY_PUBLIC_COLUMNS =
  'id, title, host_name, starts_at, time_zone, location_text, headcount_est, vibe, template_key, payment_url, cost_total_pence, guest_list_visible, cover_image_url, spotify_playlist_url, pass_on_at'

// "Your turn next" on the guest page. `active`: a guest's pickup would be honoured
// (passed on, over, not the demo). hostName: the raw host_name (the page derives the
// display name as it does elsewhere).
export interface PassOnGuestView {
  active: boolean
  hostName: string | null
}

// The party that carries an old one on (getNextParty): what the old page links to.
// Never a token or its place.
export interface NextPartyView {
  title: string
  hostName: string | null
  slug: string
  startsAt: string | null
  // The next party's own zone (null = UK), so its date reads as its host meant it.
  timeZone?: string | null
}

export interface ItemRow {
  id: string
  party_id: string
  name: string
  qty_needed: number
  sort: number
  // Host-pinned bring-list icon (0019_item_icon.sql). null = guess from the name.
  icon: ItemIconKey | null
  // "One for every N guests" (0039_enough.sql). null = no rule.
  per_guests?: number | null
  // The food need this item was added for (0039). Host-only: mapped onto
  // HostItemView.covers, never onto a guest's ItemView.
  covers?: DietaryKey | null
}

export interface ClaimRow {
  id: string
  item_id: string
  party_id: string
  guest_token: string
  guest_name: string
  qty: number
  created_at: string
}

export interface RsvpRow {
  id: string
  party_id: string
  guest_token: string
  guest_name: string
  status: RsvpStatus
  party_size: number
  updated_at: string
  // Server-side only: mapped to GuestData.reminderEmailStatus, never sent as-is.
  reminder_email?: string | null
  reminder_email_confirmed_at?: string | null
  // Food needs the guest ticked (0039). Host-only: mapped onto HostRsvpView.dietary
  // and the viewer's own GuestData.myDietary, never onto a guest's RsvpView.
  dietary?: DietaryKey[]
}

export interface SongRow {
  id: string
  party_id: string
  title: string
  artist: string | null
  added_by_name: string | null
  guest_token: string | null
  created_at: string
}

// ---- Client-safe view models (no tokens) ----
export interface ClaimView {
  id: string
  guest_name: string
  qty: number
  mine: boolean
}

export interface ItemView {
  id: string
  name: string
  qty_needed: number
  remaining: number
  // Guest-safe: the host's pinned icon, or null to guess from the name.
  icon: ItemIconKey | null
  // The host's "one for every N guests" rule (items.per_guests); null or absent =
  // no rule. Optional so older pages and app builds keep working.
  perGuests?: number | null
  claims: ClaimView[]
}

export interface RsvpView {
  id: string
  guest_name: string
  status: RsvpStatus
  party_size: number
  mine: boolean
}

// A host update pinned on the guest page. Created server-side only; `created_at`
// is formatted server-side (never re-derived in the browser) like every other date.
export interface AnnouncementView {
  id: string
  body: string
  created_at: string
}

// Host-side announcement: the same row with its timestamp already formatted
// server-side, so the client component never re-derives a date (see datetime.ts).
export interface AnnouncementAdminView {
  id: string
  body: string
  whenLabel: string
}

export interface SongView {
  id: string
  title: string
  artist: string | null
  added_by_name: string | null
  mine: boolean
}

// Remix pre-fill: guest-safe origin fields threaded into the create form when a
// converting guest lands on /create?from=slug. Title is intentionally excluded —
// the new party is theirs, and title is a required field.
export interface PartyDefaults {
  vibe: string | null
  headcount_est: number | null
  template_key: TemplateKey | null
  // Only when the visitor is the origin's own host (isOriginHost): a stranger
  // remixing a party picks their own title, as before.
  title?: string
  location_text?: string | null
  // Only for the origin's own host: the name they typed last time.
  host_name?: string
}

export interface PhotoRow {
  id: string
  party_id: string
  guest_token: string | null
  added_by_name: string | null
  image_url: string
  created_at: string
}

// Client-safe photo (no token). `mine` gates the delete affordance on the wall.
export interface PhotoView {
  id: string
  image_url: string
  added_by_name: string | null
  mine: boolean
}

// Whether the viewer's own address can receive email (0016). Only this status ever
// crosses to the client — never the address's confirmation token.
export type EmailStatus = 'none' | 'pending' | 'confirmed'

// Standard server-action return shape consumed by client components. `notice` is an
// optional sentence for a success that needs a caveat; callers may ignore it.
export type ActionResult = { ok: true; notice?: string } | { ok: false; error: string }

// One-time result of a Spotify export, read from the `yp_spotify_result` flash
// cookie and rendered as a banner on the host page. Never persisted (the durable
// playlist url/synced_at live on PartyRow); cleared after first render.
export interface SpotifyResultView {
  ok: boolean
  addedCount: number
  skipped: string[]
  error?: string
}

// ---- the host dashboard's view-model (loadHostView in src/lib/host-view.ts) ----
// One composition for every host surface: the web dashboard renders it, and the
// app's host route will return it as JSON, so the two can't drift. It never carries
// host_token or a guest token (only `mine` booleans and row ids), and every date and
// money string in it is formatted on the server.

export interface HostPartyDetails {
  title: string
  host_name: string | null
  location_text: string | null
  headcount_est: number | null
  vibe: string | null
  payment_url: string | null
  cost_total_pence: number | null
  guest_list_visible: boolean
  cover_image_url: string | null
}

// "Remind me next year". Null when the party has no date (nothing to count from) or
// its send date has already passed. Only the signed-in owner can set it (the email
// goes to their account address), so anyone else gets a pointer instead of a switch:
// to saving the party when it isn't saved yet, or to signing in to the owning account.
export type RemindNextYearView = { canSet: true; on: boolean } | { canSet: false; saved: boolean } | null

// The host dashboard's guest rows: the guest views plus `guestKey`, an opaque
// per-party identity (sha256(partyId + ':' + guest_token), first 16 hex) so two
// guests with one name stay two roster rows. Never the token or a prefix of it;
// a song added by the host has none.
type WithGuestKey<V, K = string> = V & { guestKey: K }
// A guest's food needs ride only on the host's rows (optional, so older app builds
// keep working): the guest page's RsvpView never has them.
export type HostRsvpView = WithGuestKey<RsvpView> & { dietary?: DietaryKey[] }
export type HostClaimView = WithGuestKey<ClaimView>
export type HostSongView = WithGuestKey<SongView, string | null>
// `covers`: the food need the item was added for (null = an ordinary item).
export type HostItemView = Omit<ItemView, 'claims'> & { claims: HostClaimView[]; covers?: DietaryKey | null }

// A photo on the host dashboard: whether a guest added it (so it has an uploader to
// remove), never who by token.
export type HostPhotoView = PhotoView & { byGuest: boolean }

export interface HostView {
  slug: string
  // The party's template, so the app can offer matching suggestions.
  templateKey: TemplateKey | null
  guestUrl: string
  details: HostPartyDetails
  // Party time: the label, "tomorrow" / "in 9 days" (null until dated), and the
  // "YYYY-MM-DDTHH:mm" value for a datetime-local edit input.
  whenLabel: string | null
  whenRelative: string | null
  startsAtInput: string
  // The zone those are in (Europe/London when none was set) and its words, "Madrid time".
  // Additive: an older server leaves them out, and the app then hides its zone row.
  timeZone?: string
  timeZoneLabel?: string
  // The chip-in total and what guests are shown per person (null without a total
  // or anyone going yet).
  costLabel: string | null
  perPersonLabel: string | null
  items: HostItemView[]
  rsvps: HostRsvpView[]
  songs: HostSongView[]
  photos: HostPhotoView[]
  announcements: AnnouncementAdminView[]
  spotify: { playlistUrl: string | null; syncedLabel: string | null }
  account: AccountState
  // The party has happened: the dashboard leads with "Host this again".
  isOver: boolean
  remindNextYear: RemindNextYearView
  // "Have we got enough?": the amounts proposed for the number going (labels
  // included), or null when the list already matches. Optional so older app builds
  // and pages keep working.
  enough?: EnoughView | null
  // Food needs guests ticked when replying: per need, its label, how many and who,
  // and whether the list already has an item for it. Null when nobody has ticked
  // anything. Host-only; optional so older app builds and pages keep working.
  foodNeeds?: FoodNeedsView | null
  // "Your turn next", all optional so older app builds and pages keep working.
  // passOn: this party's own switch (canSet once it's over).
  passOn?: PassOnHostView
  // The next party the old party's page links to (its host agreed), for "Remove".
  nextParty?: NextPartyView | null
  // On a party picked up from another: that party, and whether its page links here.
  continues?: ContinuesView | null
  // "Find the date": the offered dates with every voter by name (and the vote's id,
  // a removeGuest handle), and what the host can do next. Null for a party that never
  // offered dates; optional so older app builds and pages keep working.
  dateVote?: HostDateVoteView | null
}

export interface PassOnHostView {
  on: boolean
  // Server-formatted, null when off.
  sinceLabel: string | null
  // The party is over: only then can it be passed on.
  canSet: boolean
}

export interface ContinuesView {
  title: string
  slug: string
  showOnPrevious: boolean
}
