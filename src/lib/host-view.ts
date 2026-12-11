import 'server-only'
import { loadGuestData, getHostPhotos } from './parties'
import { listAnnouncements } from './announcements'
import { formatPence, suggestedPerPersonPence } from './money'
import { DEFAULT_TZ, formatRelativeDay, formatWhen, isPartyOver, toDatetimeLocalValue, zoneLabel } from './datetime'
import { accountStateFor, hashToken, type SignedInHost } from './host-auth'
import { windowFor } from './cron-emails'
import { sumGoing } from './attendance'
import { enoughView } from './enough-view'
import { foodNeedsView } from './food-needs'
import { supabaseServer } from './supabase-server'
import { reportError } from './monitoring'
import type { ContinuesView, HostView, PartyRow } from './types'

// The host-again email goes out HOST_AGAIN_DAYS after the start (runHostAgainBatch).
// Once that day has passed, ticking the box would promise an email that never comes.
// windowFor is the batch's own window, so the two can't drift: a start at or after
// today's run's upper edge hasn't been mailed yet.
function remindable(startsAt: string | null): boolean {
  if (!startsAt) return false
  return new Date(startsAt).getTime() >= windowFor('host_again', new Date()).hi.getTime()
}

// The opaque per-guest key for the dashboard roster (HostRsvpView etc.): stable
// for one guest on one party, different across parties, and not reversible to the
// token. Computed inside loadGuestData's mapper, so the token never leaves it.
function guestKeyFor(partyId: string, guestToken: string): string {
  return hashToken(`${partyId}:${guestToken}`).slice(0, 16)
}

// On a party picked up from another ("Your turn next"): that party's title and slug
// (the new host came from its page, so neither is news to them), and whether its page
// links here. Null when it continues nothing, or the old party has gone.
async function continuesView(party: PartyRow): Promise<ContinuesView | null> {
  if (!party.continues_party_id) return null
  const { data, error } = await supabaseServer()
    .from('parties')
    .select('title, guest_slug')
    .eq('id', party.continues_party_id)
    .maybeSingle()
  if (error) reportError('host-view', 'continued party lookup failed', { err: error, throttle: 'host-view:continues' })
  if (!data) return null
  return { title: data.title as string, slug: data.guest_slug as string, showOnPrevious: party.show_on_previous }
}

/**
 * Everything a host dashboard shows for a party the caller has already proved they
 * host (the page or route does the gating). Null if the party has gone. Built from
 * client-safe views only: never host_token, never a guest token — guest rows carry
 * an opaque guestKey instead (see guestKeyFor).
 */
export async function loadHostView(party: PartyRow, signedInHost: SignedInHost | null): Promise<HostView | null> {
  const loaded = await loadGuestData(party.guest_slug, null, (token) => guestKeyFor(party.id, token))
  if (!loaded) return null
  const { items, rsvps, songs } = loaded.data

  const [photos, announcements, continues] = await Promise.all([
    getHostPhotos(party.id),
    listAnnouncements(party.id),
    continuesView(party),
  ])
  const isOver = isPartyOver(party.starts_at)
  const tz = party.time_zone

  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
  const account = accountStateFor(party.owner_id, signedInHost)
  const perPerson = suggestedPerPersonPence(party.cost_total_pence, sumGoing(loaded.data.rsvps))

  return {
    slug: party.guest_slug,
    templateKey: party.template_key,
    guestUrl: `${site}/p/${party.guest_slug}`,
    details: {
      title: party.title,
      host_name: party.host_name,
      location_text: party.location_text,
      headcount_est: party.headcount_est,
      vibe: party.vibe,
      payment_url: party.payment_url,
      cost_total_pence: party.cost_total_pence,
      guest_list_visible: party.guest_list_visible,
      cover_image_url: party.cover_image_url,
    },
    whenLabel: formatWhen(party.starts_at, tz),
    whenRelative: formatRelativeDay(party.starts_at, new Date(), tz),
    startsAtInput: toDatetimeLocalValue(party.starts_at, tz),
    timeZone: tz ?? DEFAULT_TZ,
    timeZoneLabel: zoneLabel(tz),
    costLabel: party.cost_total_pence != null ? formatPence(party.cost_total_pence) : null,
    perPersonLabel: perPerson != null ? formatPence(perPerson) : null,
    items,
    rsvps,
    songs,
    photos,
    announcements: announcements.map((a) => ({
      id: a.id,
      body: a.body,
      whenLabel: formatWhen(a.created_at, tz) ?? '',
    })),
    spotify: { playlistUrl: party.spotify_playlist_url, syncedLabel: formatWhen(party.spotify_synced_at, tz) },
    account,
    isOver,
    // The owner's session is the consent (see hostSetRemindNextYear), so a host-link
    // visitor who isn't signed in to the owning account gets no switch.
    remindNextYear: !remindable(party.starts_at)
      ? null
      : account.kind === 'owned'
        ? { canSet: true, on: party.remind_next_year }
        : { canSet: false, saved: party.owner_id !== null },
    // For the app: proposed from the same rows, by the helper applyEnough re-runs on
    // "Update list" (it never trusts these numbers back from the client). The web
    // dashboard works the card out itself from the rows it shows (see HostAdmin).
    enough: enoughView(items, rsvps, party.headcount_est),
    // Host-only, from the host branch's rows (the guest page's never carry it); the
    // web dashboard works it out itself from the rows it shows, like the card above.
    foodNeeds: foodNeedsView(rsvps, items),
    // "Your turn next": this party's own pass-on switch, the next party its page links
    // to (from the same read as the guest page's), and what this party continues.
    passOn: { on: party.pass_on_at !== null, sinceLabel: formatWhen(party.pass_on_at, tz), canSet: isOver },
    nextParty: loaded.data.nextParty ?? null,
    continues,
    dateVote: loaded.data.dateVote ?? null,
  }
}
