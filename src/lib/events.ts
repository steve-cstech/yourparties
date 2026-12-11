import 'server-only'
import { supabaseServer } from './supabase-server'
import { reportError } from './monitoring'

export type EventName =
  | 'party_created'
  | 'link_shared'
  | 'guest_viewed'
  | 'guest_claimed'
  | 'guest_unclaimed'
  // Quantity edit on a claim the guest already holds (0020_update_claim.sql):
  // same funnel family as guest_claimed/unclaimed — a refinement behaviour.
  | 'guest_claim_updated'
  | 'guest_rsvped'
  | 'song_added'
  | 'cta_clicked'
  | 'guest_to_host_converted'
  // Spotify export funnel. New event *names* — they add a dimension without
  // polluting any existing denominator. Must match the events_name_check CHECK.
  | 'spotify_export_started'
  | 'spotify_export_completed'
  | 'spotify_export_failed'
  // Viral-growth surfaces (add-to-calendar + post-party recap). Must match the
  // events_name_check CHECK extended in 0005_growth_events.sql.
  | 'calendar_added'
  | 'recap_viewed'
  | 'recap_shared'
  | 'recap_photo_added'
  // Host account sign-in method (0015_social_signin.sql): which route hosts
  // actually use — emailed link vs Google vs Apple. Host-side telemetry only:
  // it can never enter a guest denominator (recordView already excludes hosts),
  // and logEvent still swallows failures.
  | 'host_signed_in'
  | 'host_signin_failed'
  // Host-chosen bring-list icon (0019_item_icon.sql). `matched_guess` records
  // whether the host accepted the name-based guess or overrode it. Host-side
  // telemetry: it can't enter a guest denominator (recordView excludes hosts),
  // and logEvent still swallows failures.
  | 'item_icon_set'
  // "Find the date" (0041_date_vote.sql): a guest's vote on the offered dates (logged
  // only when countsAsGuestFunnel, like every guest event) and the host's pick.
  | 'date_voted'
  | 'date_picked'

export interface EventInput {
  name: EventName
  party_id?: string | null
  guest_token?: string | null
  origin_party_id?: string | null
  props?: Record<string, unknown>
}

// Append-only funnel write. Logging must never break a user action, so failures
// are swallowed (with a server-side warning) rather than thrown.
export async function logEvent(input: EventInput): Promise<void> {
  try {
    const sb = supabaseServer()
    const { error } = await sb.from('events').insert({
      name: input.name,
      party_id: input.party_id ?? null,
      guest_token: input.guest_token ?? null,
      origin_party_id: input.origin_party_id ?? null,
      props: input.props ?? {},
    })
    if (error) {
      reportError('events', `insert failed: ${input.name}`, {
        err: error,
        extra: { code: error.code },
        throttle: `events:${input.name}`,
      })
    }
  } catch (err) {
    reportError('events', `insert threw: ${input.name}`, { err, throttle: `events:${input.name}` })
  }
}

// Seconds between a guest's FIRST view of the origin party and now (= conversion time).
// Returns null if we can't find a prior view.
export async function secondsFromFirstView(
  originPartyId: string,
  originGuestToken: string,
): Promise<number | null> {
  try {
    const sb = supabaseServer()
    const { data, error } = await sb
      .from('events')
      .select('created_at')
      .eq('name', 'guest_viewed')
      .eq('party_id', originPartyId)
      .eq('guest_token', originGuestToken)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()
    if (error || !data) return null
    const first = new Date(data.created_at as string).getTime()
    return Math.max(0, Math.round((Date.now() - first) / 1000))
  } catch {
    return null
  }
}
