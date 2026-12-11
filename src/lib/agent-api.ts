import 'server-only'
import { insertParty, NO_ORIGIN, type InsertedParty } from './create-party'
import { getPartyPublic } from './parties'
import { supabaseServer } from './supabase-server'
import { rateLimit, secondsUntilWindowEnd } from './rate-limit'
import { DEFAULT_TZ, partyStartToUtc } from './datetime'
import { reportError, reportWarning } from './monitoring'
import type { ApiCreatePartyInput } from './validation'
import { siteUrl } from './site-url'

// The assistant channel: what POST /api/v1/parties and the MCP tools at /api/mcp
// share, so the two doors have one schema, one core and ONE budget.
//
// It is open on purpose: no API key and no CAPTCHA, because an assistant creating a
// party for its user can do neither. The abuse model is therefore the caps:
//   - per IP (per /64): AGENT_CREATE_PER_IP_HOUR. Assistant egress IPs are shared, so
//     this mostly stops a single script.
//   - global: AGENT_CREATE_GLOBAL_DAY. The real ceiling. Kept low so the channel can't
//     mint thousands of public pages a day on our domain (phishing, spam), and so that
//     exhausting it locks real assistants out for at most a day. Raise it from data.
// Both fail CLOSED in production when Redis is absent or erroring: a per-instance
// memory limiter is no cap on a public write. Bad parties go through the existing
// report + takedown path.
//
// Assistants never get attribution (`from`, `via`): an origin with no converting
// guest would count in k_factor without anyone having converted.

export const AGENT_CREATE_PER_IP_HOUR = 5
export const AGENT_CREATE_GLOBAL_DAY = 50
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

// Reads are cheap but still public: the same per-IP pace as a guest page view.
const AGENT_VIEW_PER_MINUTE = 120

export type AgentResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: 404 | 429 | 500; error: string; message: string; retryAfter?: number }


// The order matters to the funnel: until the host opens host_url (which drops the
// host cookie), their own visit to guest_url would count as a guest view. Once the
// native app is installed, host_url is a universal/App Link (src/lib/app-links.ts):
// it opens the app and drops no browser cookie, so that visit can still count. The
// agent bucket in admin_metrics keeps that noise apart from human parties.
export const HOST_LINK_FIRST_NOTE =
  'Give host_url to your user first, privately: it is the only way to manage the party ' +
  '(edit details, see who is coming) and must never be posted where guests can see it. ' +
  'Ask them to open it before anything else. Then share guest_url with the guests: ' +
  'anyone with it can RSVP, claim what to bring and add songs, with no account or app.'

export interface AgentCreatedParty {
  guest_url: string
  host_url: string
  starts_at: string | null
  note: string
}

export async function createPartyForAgent(
  input: ApiCreatePartyInput,
  ip: string,
): Promise<AgentResult<AgentCreatedParty>> {
  // Per IP first, so one caller over its own limit can't spend the global budget.
  if (!(await rateLimit(`api-create:${ip}`, AGENT_CREATE_PER_IP_HOUR, HOUR_MS, { failClosed: true }))) {
    return {
      ok: false,
      status: 429,
      error: 'rate_limited',
      message: `Too many new parties from this address: the limit is ${AGENT_CREATE_PER_IP_HOUR} an hour. Try again later.`,
      retryAfter: secondsUntilWindowEnd(HOUR_MS),
    }
  }
  if (!(await rateLimit('api-create:global', AGENT_CREATE_GLOBAL_DAY, DAY_MS, { failClosed: true }))) {
    // Every assistant is refused until the day rolls over, so this should be seen:
    // either real demand (raise the cap) or someone spending it to lock the door.
    reportWarning('agent-api', 'global daily cap reached', { throttle: 'agent-api:global-cap' })
    return {
      ok: false,
      status: 429,
      error: 'daily_limit',
      message: `Assistants have created as many parties as we allow today. Try again tomorrow, or your user can make it themselves at ${siteUrl()}/create.`,
      retryAfter: secondsUntilWindowEnd(DAY_MS),
    }
  }

  let created: InsertedParty
  try {
    created = await insertParty({
      draft: {
        title: input.title,
        template_key: input.template_key,
        starts_at: input.starts_at,
        time_zone: input.time_zone,
        location_text: input.location_text || null,
        host_name: input.host_name || null,
        // An empty list means "none given", so the template still seeds.
        items: input.items?.length ? input.items : undefined,
        songs: input.songs ?? undefined,
      },
      ownerId: null,
      origin: NO_ORIGIN,
      source: 'agent',
    })
  } catch (err) {
    // The core's errors carry database detail; the caller only learns it failed.
    reportError('agent-api', 'create failed', { err })
    return { ok: false, status: 500, error: 'server_error', message: 'Could not create the party. Try again.' }
  }

  return {
    ok: true,
    value: {
      guest_url: `${siteUrl()}/p/${created.guestSlug}`,
      host_url: `${siteUrl()}/p/${created.guestSlug}/host/${created.hostToken}`,
      starts_at: partyStartToUtc(input.starts_at, input.time_zone),
      note: HOST_LINK_FIRST_NOTE,
    },
  }
}

export interface AgentPartyView {
  title: string
  starts_at: string | null
  // The zone the party's wall-clock time is shown in (Europe/London when none was set).
  time_zone: string
  location_text: string | null
  host_name: string | null
  guest_url: string
  items: { name: string; qty_needed: number; remaining: number }[]
}

// A guest slug, or a guest link pasted whole (assistants are often handed the link).
function slugFromInput(raw: string): string {
  const s = raw.trim()
  const m = s.match(/\/p\/([^/?#]+)/)
  return m ? m[1] : s
}

/**
 * What an assistant may read about a party: the facts on the invitation and how much
 * of each bring-list item is still needed. Built from PARTY_PUBLIC_COLUMNS plus item
 * quantities and claim SUMS only — never loadGuestData, whose view-model carries the
 * names of who's coming and who's bringing what. No names, no tokens, no ids.
 */
export async function getPartyForAgent(slugOrUrl: string, ip: string): Promise<AgentResult<AgentPartyView>> {
  if (!(await rateLimit(`agent-view:${ip}`, AGENT_VIEW_PER_MINUTE, 60 * 1000))) {
    return {
      ok: false,
      status: 429,
      error: 'rate_limited',
      message: 'Too many requests from this address. Try again in a minute.',
      retryAfter: secondsUntilWindowEnd(60 * 1000),
    }
  }
  const slug = slugFromInput(slugOrUrl)
  const party = slug.length <= 40 ? await getPartyPublic(slug) : null
  if (!party) return { ok: false, status: 404, error: 'not_found', message: 'No party at that link.' }

  const sb = supabaseServer()
  const [itemsRes, claimsRes] = await Promise.all([
    sb.from('items').select('id, name, qty_needed').eq('party_id', party.id).order('sort', { ascending: true }),
    sb.from('claims').select('item_id, qty').eq('party_id', party.id),
  ])
  const claimed = new Map<string, number>()
  for (const c of (claimsRes.data ?? []) as { item_id: string; qty: number }[]) {
    claimed.set(c.item_id, (claimed.get(c.item_id) ?? 0) + c.qty)
  }
  return {
    ok: true,
    value: {
      title: party.title,
      // Same shape create_party returns (Postgres gives +00:00, not Z).
      starts_at: party.starts_at ? new Date(party.starts_at).toISOString() : null,
      time_zone: party.time_zone ?? DEFAULT_TZ,
      location_text: party.location_text,
      host_name: party.host_name,
      guest_url: `${siteUrl()}/p/${slug}`,
      items: ((itemsRes.data ?? []) as { id: string; name: string; qty_needed: number }[]).map((it) => ({
        name: it.name,
        qty_needed: it.qty_needed,
        remaining: Math.max(0, it.qty_needed - (claimed.get(it.id) ?? 0)),
      })),
    },
  }
}
