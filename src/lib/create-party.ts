import 'server-only'
import { supabaseServer } from './supabase-server'
import { newGuestSlug, newHostToken } from './tokens'
import { ruledSeedItemsFor } from './templates'
import { suggestedQty } from './enough'
import { logEvent, secondsFromFirstView } from './events'
import { normalizeTimeZone, partyStartToUtc } from './datetime'
import { reportError } from './monitoring'
import type { RemixOrigin } from './parties'
import type { TemplateKey } from './types'
import { MAX_ITEMS_PER_PARTY } from './validation'

// The one way a party is born. Both doors call it: the createParty server action (the
// /create form) and the assistant channel (POST /api/v1/parties and the MCP
// create_party tool). It writes the row, seeds the bring-list and playlist and logs
// the funnel events. Everything that depends on the request — cookies, rate limits,
// CAPTCHA, the redirect — stays with the caller, which resolves the origin first.

// A remix copies the origin's whole bring-list, up to the party cap (a smaller cap
// silently dropped items past it).
const MAX_REMIX_ITEMS = MAX_ITEMS_PER_PARTY

export interface PartyDraft {
  title: string
  template_key: TemplateKey
  // Naive wall-clock (the form's datetime-local, read in time_zone) or an ISO instant
  // with an offset. Null-safe: anything unparseable is stored as null, never thrown,
  // so a bad date can't 500 creation. The API rejects such a value before it gets here.
  starts_at?: string | null
  // The zone starts_at is typed in and the party is shown in. Absent, or not a real zone,
  // means Europe/London (never a refusal). A remix takes the NEW host's zone, never the
  // origin's.
  time_zone?: string | null
  // "Find the date": UTC instants for guests to vote on (already checked by
  // parseDateOptions). When given, the party starts with no date (starts_at is
  // ignored) and the host picks one later.
  date_options?: string[]
  location_text?: string | null
  headcount_est?: number | null
  vibe?: string | null
  host_name?: string | null
  // Given: seeded as-is (an assistant's list), icons guessed from the
  // name. Absent: the remixed party's list, else the template's.
  items?: { name: string; qty_needed: number }[]
  songs?: { title: string; artist?: string | null }[]
}

// Where the party came from, already resolved by the caller (it needs cookies).
// originPartyId is set only when a conversion is CREDITED; remixSource is set for
// every remix, credited or not.
export interface PartyOrigin {
  remixSource: RemixOrigin | null
  fromDemo: boolean
  ownRemix: boolean
  originPartyId: string | null
  originGuestToken: string | null
  // 'pass_on' only for a pickup passOnHonoured accepted; anything else arrives as null.
  via: 'host_again' | 'pass_on' | null
  // "Your turn next": the party this one carries on (an honoured pickup only), and
  // whether its page may link here (the new host's tick box). Never affects credit.
  continuesPartyId?: string | null
  showOnPrevious?: boolean
}

// No remix and no attribution. The assistant channel always uses this: it takes no
// `from`, because an origin with no converting guest would inflate k_factor.
export const NO_ORIGIN: PartyOrigin = {
  remixSource: null,
  fromDemo: false,
  ownRemix: false,
  originPartyId: null,
  originGuestToken: null,
  via: null,
}

export interface InsertPartyArgs {
  draft: PartyDraft
  ownerId: string | null
  origin: PartyOrigin
  // 'agent' = created by an assistant through the API or MCP, 'app' = by the native
  // app. Recorded on party_created so admin_metrics can report those parties apart
  // from the form's.
  source: 'form' | 'agent' | 'app'
  // Where a web-form host came from (host-source.ts: a campaign tag or the referring
  // site), already normalised. Logged on party_created only when present.
  ref?: string | null
}

export interface InsertedParty {
  partyId: string
  guestSlug: string
  hostToken: string
}

export async function insertParty({
  draft,
  ownerId,
  origin,
  source,
  ref,
}: InsertPartyArgs): Promise<InsertedParty> {
  const sb = supabaseServer()

  const timeZone = normalizeTimeZone(draft.time_zone)

  // --- mint capabilities + insert (retry on the astronomically-rare slug collision) ---
  const hostToken = newHostToken()
  let partyId: string | null = null
  let guestSlug = ''
  for (let attempt = 0; attempt < 5 && !partyId; attempt++) {
    guestSlug = newGuestSlug()
    const { data, error } = await sb
      .from('parties')
      .insert({
        guest_slug: guestSlug,
        host_token: hostToken,
        // Auto-owned when the creator is signed in, so the party shows up in
        // /parties without a separate "save" step. attachPartyToHost is for
        // claiming existing anon parties; new ones can be owned at birth.
        owner_id: ownerId,
        title: draft.title,
        starts_at: draft.date_options?.length ? null : partyStartToUtc(draft.starts_at, timeZone),
        time_zone: timeZone,
        location_text: draft.location_text ?? null,
        headcount_est: draft.headcount_est ?? null,
        vibe: draft.vibe ?? null,
        host_name: draft.host_name ?? null,
        template_key: draft.template_key,
        origin_party_id: origin.originPartyId,
        origin_guest_token: origin.originGuestToken,
        continues_party_id: origin.continuesPartyId ?? null,
        show_on_previous: !!origin.continuesPartyId && !!origin.showOnPrevious,
      })
      .select('id')
      .maybeSingle()
    if (error) {
      if (error.code === '23505') continue // unique_violation on slug -> regenerate
      throw new Error('create failed: ' + error.message)
    }
    partyId = (data?.id as string | undefined) ?? null
  }
  if (!partyId) throw new Error('could not allocate a unique slug')

  // --- seed items: the given list, else the remixed party's actual list, else the template ---
  // The remix list is used only while the remixer keeps the origin's starter-list
  // choice; picking a different chip means they want that template instead. Only
  // names, quantities and the host's icon picks are copied — never claims or who
  // brought what. A null icon means "guess from the name" (guessItemIcon).
  //
  // A template item's rule ("one for every N guests") is stored with it, and with the
  // host's rough headcount it sizes the item — but not for the assistant channel,
  // whose caller states the list it wants. A remix copies the rule with the amounts.
  const { remixSource } = origin
  type Seed = { name: string; qty_needed: number; sort: number; icon: string | null; per_guests: number | null }
  let seeds: Seed[]
  if (draft.items) {
    seeds = draft.items.map((it, i) => ({ name: it.name, qty_needed: it.qty_needed, sort: i, icon: null, per_guests: null }))
  } else {
    const headcount = source !== 'agent' ? (draft.headcount_est ?? 0) : 0
    seeds = ruledSeedItemsFor(draft.template_key).map((s) => ({
      name: s.name,
      qty_needed: s.per_guests && headcount > 0 ? suggestedQty(s.per_guests, headcount) : s.qty_needed,
      sort: s.sort,
      icon: null,
      per_guests: s.per_guests ?? null,
    }))
    if (remixSource && remixSource.template_key === draft.template_key) {
      const { data: originItems } = await sb
        .from('items')
        .select('name, qty_needed, sort, icon, per_guests')
        .eq('party_id', remixSource.id)
        .order('sort', { ascending: true })
        .limit(MAX_REMIX_ITEMS)
      if (originItems?.length) {
        seeds = originItems.map((it, i) => ({
          name: it.name as string,
          qty_needed: it.qty_needed as number,
          sort: i,
          icon: (it.icon as string | null) ?? null,
          per_guests: (it.per_guests as number | null) ?? null,
        }))
      }
    }
  }
  // A failed seed doesn't undo the party (the host can add items by hand), but it is
  // reported: through the assistant channel it means a 201 with an empty list.
  if (seeds.length) {
    const { error } = await sb
      .from('items')
      .insert(
        seeds.map((s) => ({
          party_id: partyId,
          name: s.name,
          qty_needed: s.qty_needed,
          sort: s.sort,
          icon: s.icon,
          per_guests: s.per_guests,
        })),
      )
    if (error) {
      reportError('create-party', 'item seeding failed', { err: error, extra: { source }, throttle: 'create-party:items' })
    }
  }

  // --- the dates to vote on. Reported, not thrown, like the seeds: the party exists,
  // and the host can offer dates again from the dashboard. ---
  if (draft.date_options?.length) {
    const { error } = await sb
      .from('date_options')
      .insert(draft.date_options.map((starts_at) => ({ party_id: partyId, starts_at })))
    if (error) {
      reportError('create-party', 'date options failed', { err: error, extra: { source }, throttle: 'create-party:dates' })
    }
  }

  // --- seed songs (host-added, no guest token) ---
  if (draft.songs?.length) {
    const { error } = await sb.from('songs').insert(
      draft.songs.map((s) => ({
        party_id: partyId,
        title: s.title,
        artist: s.artist ?? null,
        added_by_name: 'Host',
        guest_token: null,
      })),
    )
    if (error) {
      reportError('create-party', 'song seeding failed', { err: error, extra: { source }, throttle: 'create-party:songs' })
    }
  }

  // --- funnel events ---
  const { originPartyId, originGuestToken } = origin
  const isConversion = !!originPartyId
  await logEvent({
    name: 'party_created',
    party_id: partyId,
    origin_party_id: originPartyId,
    props: {
      template_key: draft.template_key,
      // So non-UK hosts can be counted. Present only when a zone was sent (the form
      // always sends the browser's), so a party with none keeps its props as before.
      ...(timeZone ? { time_zone: timeZone } : {}),
      is_origin_conversion: isConversion,
      // Remix lift: this party was seeded from an origin's settings via ?from=slug.
      // Split from is_origin_conversion: a host remixing their own party (or the
      // demo) still gets the pre-fill, so the lift stays measurable even though
      // no attribution is credited.
      remixed_from_origin: !!remixSource && !origin.fromDemo,
      from_demo: origin.fromDemo,
      // Repeat hosting. remix_of is recorded for EVERY remix, credited or not, so an
      // owner's own remix keeps its source: the host-again batch skips a party that
      // already has one, and admin_metrics counts host-again conversions by it.
      remix_of: remixSource?.id ?? null,
      own_remix: origin.ownRemix,
      via: origin.via,
      // Accounts instrumentation: how many parties are created while signed in.
      signed_in: !!ownerId,
      // The form carries no source key; agent and app are tagged so admin_metrics can split them.
      ...(source !== 'form' ? { source } : {}),
      // Where the host came from, for /admin's "Where new hosts came from". Present only
      // when known, so a party with none keeps its props as before.
      ...(ref ? { ref } : {}),
    },
  })
  if (isConversion) {
    const secs = originGuestToken
      ? await secondsFromFirstView(originPartyId as string, originGuestToken)
      : null
    await logEvent({
      name: 'guest_to_host_converted',
      party_id: partyId,
      guest_token: originGuestToken,
      origin_party_id: originPartyId,
      props: { origin_guest_token: originGuestToken, seconds_from_first_view: secs },
    })
  }

  return { partyId, guestSlug, hostToken }
}
