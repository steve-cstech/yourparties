import { reportError } from './monitoring'
import 'server-only'
import { supabaseServer } from './supabase-server'

// The section-1 success table. The numbers come from one SECURITY DEFINER RPC
// (admin_metrics, currently 0047_admin_metrics_origin_from_events.sql) so the conversion join runs in the database
// rather than over the wire; this module just types it and pairs each number with the
// definition and target the spec sets, so the page can't drift from the plan.

export interface AdminMetrics {
  viewers: number
  converters: number
  conversion_pct: number
  parties_created: number
  guests_per_party: number
  participants: number
  participation_pct: number
  k_factor: number
  second_gen: number
  open_reports: number
  // Repeat hosting (0024).
  repeat_host_pct: number
  host_again_sent: number
  host_again_converted: number
  // The assistant channel (0025): parties made through the API or MCP, and conversion
  // split by whether the viewer's party was one of them.
  agent_parties: number
  agent_viewers: number
  agent_converters: number
  agent_conversion_pct: number
  // The native app (0031): parties created through POST /api/app/v1/parties.
  app_parties: number
  app_viewers: number
  app_converters: number
  app_conversion_pct: number
  human_conversion_pct: number
}

export interface MetricRow {
  key: keyof AdminMetrics
  label: string
  definition: string
  target: string
  /** Whether the current value is at or above the target to keep investing. */
  onTarget: boolean | null
  display: string
}

export async function getAdminMetrics(): Promise<AdminMetrics | null> {
  const { data, error } = await supabaseServer().rpc('admin_metrics')
  if (error || !data) return null
  return data as AdminMetrics
}

export interface HostSourceRow {
  source: string
  parties: number
}

// "Where new hosts came from": new parties over the last 30 days by how their host
// found us (admin_host_sources, 0044), most first. Null when it can't be read.
export async function getHostSources(
  sb: Pick<ReturnType<typeof supabaseServer>, 'rpc'> = supabaseServer(),
): Promise<HostSourceRow[] | null> {
  const { data, error } = await sb.rpc('admin_host_sources')
  if (error || !data) {
    reportError('admin', 'host sources failed', { err: error ?? new Error('no data'), throttle: 'admin:host-sources' })
    return null
  }
  return (data as { source: string; parties: number | string }[]).map((r) => ({
    source: r.source,
    parties: Number(r.parties),
  }))
}

// Section 1 of the launch spec, in order. `onTarget` is deliberately null for the
// counts that are informational rather than pass/fail.
export function metricRows(m: AdminMetrics): MetricRow[] {
  return [
    {
      key: 'conversion_pct',
      label: 'Guest→host conversion',
      definition: 'Unique guest viewers who create a party within 30 days, over all such viewers',
      target: '≥ 10%',
      onTarget: m.conversion_pct >= 10,
      display: `${m.conversion_pct}%`,
    },
    {
      key: 'guests_per_party',
      label: 'Guests per party',
      definition: 'Unique guest viewers per party',
      target: '≥ 8',
      onTarget: m.guests_per_party >= 8,
      display: String(m.guests_per_party),
    },
    {
      key: 'participation_pct',
      label: 'Guest participation',
      definition: 'Viewers who RSVP, claim an item or add a song',
      target: '≥ 50%',
      onTarget: m.participation_pct >= 50,
      display: `${m.participation_pct}%`,
    },
    {
      key: 'k_factor',
      label: 'Viral factor (K)',
      definition: 'New parties created from guest pages, per party started fresh (parties that still exist; a deleted origin keeps its credit)',
      target: '≥ 0.5',
      onTarget: m.k_factor >= 0.5,
      display: String(m.k_factor),
    },
    {
      key: 'second_gen',
      label: 'Second-generation parties',
      definition: 'Parties created by a guest of a party that was itself created by a guest (still counted if that party was deleted)',
      target: '≥ 1',
      onTarget: m.second_gen >= 1,
      display: String(m.second_gen),
    },
    {
      key: 'parties_created',
      label: 'Parties created',
      definition: 'All parties ever created',
      target: '–',
      onTarget: null,
      display: String(m.parties_created),
    },
    {
      key: 'viewers',
      label: 'Guest viewers',
      definition: 'Unique guests who viewed a party (bots, hosts and the demo excluded)',
      target: '–',
      onTarget: null,
      display: String(m.viewers),
    },
    {
      key: 'converters',
      label: 'Converted guests',
      definition: 'Viewers who went on to create their own party',
      target: '–',
      onTarget: null,
      display: String(m.converters),
    },
    {
      key: 'repeat_host_pct',
      label: 'Repeat hosts',
      definition:
        'Accounts with 2+ parties, over accounts with any. A floor: repeats by hosts without an account are invisible',
      target: '–',
      onTarget: null,
      display: `${m.repeat_host_pct}%`,
    },
    {
      key: 'host_again_sent',
      label: 'Host-again emails sent',
      // email_sends.outcome (0026). Claims from before it recorded none and still count.
      definition: 'Opt-in "remind me next year" emails that went out, one per party (not those held back by an unsubscribe or a failed send)',
      target: '–',
      onTarget: null,
      display: String(m.host_again_sent),
    },
    {
      key: 'host_again_converted',
      label: 'Host-again conversions',
      definition: 'Host-again emails followed within 30 days by a party remixed from that party',
      target: '–',
      onTarget: null,
      display: String(m.host_again_converted),
    },
    {
      key: 'agent_parties',
      label: 'Parties made by assistants',
      definition: 'Parties created through the API or the MCP endpoint',
      target: '–',
      onTarget: null,
      display: String(m.agent_parties),
    },
    {
      key: 'agent_conversion_pct',
      label: 'Conversion, assistant-made parties',
      // A host who opens the guest link before the host link counts as a viewer
      // (no host cookie yet), so this side can read low; that's why it's split out.
      definition:
        'Guest→host conversion among viewers of parties an assistant created. Can include a host who opened the guest link first',
      target: '–',
      onTarget: null,
      display: `${m.agent_conversion_pct}% of ${m.agent_viewers}`,
    },
    {
      key: 'app_parties',
      label: 'Parties made in the app',
      definition: "Parties created in the native app. A party made on the web and then managed from the app stays under 'other parties'",
      target: '–',
      onTarget: null,
      display: String(m.app_parties),
    },
    {
      key: 'app_conversion_pct',
      label: 'Conversion, app-made parties',
      definition:
        "Guest→host conversion among viewers of parties created in the app. Their host has no host cookie in the phone's browser, so their own taps on the guest link count as views",
      target: '–',
      onTarget: null,
      display: `${m.app_conversion_pct}% of ${m.app_viewers}`,
    },
    {
      key: 'human_conversion_pct',
      label: 'Conversion, other parties',
      definition: 'Guest→host conversion among viewers of every party made neither by an assistant nor in the app',
      target: '–',
      onTarget: null,
      display: `${m.human_conversion_pct}% of ${m.viewers - m.agent_viewers - m.app_viewers}`,
    },
  ]
}
