import 'server-only'
import { supabaseServer } from './supabase-server'
import { rateLimit } from './rate-limit'
import { reportError } from './monitoring'
import type { FetchLike } from './social-auth'

// Push notifications to a party's owner in the native app (Milestone 4b).
//
// - Only the OWNER's devices (a signed-in account), only enabled ones, and only
//   while the session that registered them is live: a device row is tied to its
//   session (0033), so signing out or an Apple revocation stops it.
// - The web guest actions call notifyHost inside after(), and only when the action
//   counted as guest funnel activity (countsAsGuestFunnel), so the host's own
//   clicks and demo parties never notify anyone.
// - Inert while EXPO_ACCESS_TOKEN is unset. Throttled per party; a dropped push is
//   silent. Never throws: a push must never break or slow a guest's action.
// - Receipts are swept opportunistically after each send (no cron): Expo reports a
//   dead token (DeviceNotRegistered) on the ticket or, later, on its receipt.

export type PushKind =
  | 'rsvp_yes'
  | 'rsvp_maybe'
  | 'rsvp_no'
  | 'claim'
  | 'claim_updated'
  | 'song'
  | 'photo'
  | 'date_vote'

export type PushDeps = { fetch?: FetchLike; accessToken?: string | null; timeoutMs?: number }
export type PushResult = 'inert' | 'no_devices' | 'throttled' | 'sent' | 'failed'

const SEND_URL = 'https://exp.host/--/api/v2/push/send'
const RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts'
const HOUR = 60 * 60 * 1000
export const PUSH_PER_PARTY_HOURLY_MAX = 20
const MAX_DEVICES = 20
const RECEIPT_AFTER_MS = 15 * 60 * 1000
const TICKET_TTL_MS = 24 * HOUR
const RECEIPT_BATCH = 300
// Each Expo call gives up after this, so a hung exp.host can't hold every guest
// action's after() open until the function's own limit.
export const PUSH_TIMEOUT_MS = 5000

const SENTENCE: Record<PushKind, (name: string) => string> = {
  rsvp_yes: (n) => `${n} is coming`,
  rsvp_maybe: (n) => `${n} might come`,
  rsvp_no: (n) => `${n} can't make it`,
  claim: (n) => `${n} is bringing something`,
  claim_updated: (n) => `${n} changed what they're bringing`,
  song: (n) => `${n} added a song`,
  photo: (n) => `${n} added a photo`,
  date_vote: (n) => `${n} voted on the date`,
}

const cut = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + '…' : s)

export function pushText(kind: PushKind, guestName: string, partyTitle: string): { title: string; body: string } {
  const name = cut(guestName.trim() || 'A guest', 40)
  return { title: cut(partyTitle.trim(), 60), body: SENTENCE[kind](name) }
}

function resolveDeps(deps: PushDeps) {
  return {
    fetch: deps.fetch ?? fetch,
    accessToken: deps.accessToken === undefined ? process.env.EXPO_ACCESS_TOKEN || null : deps.accessToken,
    timeoutMs: deps.timeoutMs ?? PUSH_TIMEOUT_MS,
  }
}

type ExpoDeps = { fetch: FetchLike; accessToken: string; timeoutMs: number }

async function expoPost(d: ExpoDeps, url: string, body: unknown): Promise<unknown> {
  const res = await d.fetch(url, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${d.accessToken}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(d.timeoutMs),
  })
  if (!res.ok) throw new Error(`expo ${new URL(url).pathname} answered ${res.status}`)
  return res.json()
}

type ExpoTicket = { status: 'ok'; id: string } | { status: 'error'; message?: string; details?: { error?: string } }
type ExpoReceipt = { status: 'ok' } | { status: 'error'; message?: string; details?: { error?: string } }
const isDeadDevice = (t: ExpoTicket | ExpoReceipt | undefined) =>
  t?.status === 'error' && t.details?.error === 'DeviceNotRegistered'

export async function notifyHost(partyId: string, kind: PushKind, guestName: string, deps: PushDeps = {}): Promise<PushResult> {
  const d = resolveDeps(deps)
  if (!d.accessToken) return 'inert'
  const send: ExpoDeps = { fetch: d.fetch, accessToken: d.accessToken, timeoutMs: d.timeoutMs }
  try {
    const sb = supabaseServer()
    const { data: party, error: partyError } = await sb
      .from('parties')
      .select('owner_id, title, guest_slug')
      .eq('id', partyId)
      .maybeSingle()
    if (partyError) throw partyError
    if (!party?.owner_id) return 'no_devices'

    const { data: devices, error: devError } = await sb
      .from('host_devices')
      .select('id, expo_push_token, host_sessions!inner(expires_at)')
      .eq('host_id', party.owner_id as string)
      .eq('enabled', true)
      .gt('host_sessions.expires_at', new Date().toISOString())
      .order('last_seen_at', { ascending: false })
      .limit(MAX_DEVICES)
    if (devError) throw devError
    if (!devices?.length) return 'no_devices'

    // Counted only once there is someone to tell, so a quiet party's guests can't
    // use up the hour before the host turns notifications on.
    if (!(await rateLimit(`push:party:${partyId}`, PUSH_PER_PARTY_HOURLY_MAX, HOUR))) return 'throttled'

    const { title, body } = pushText(kind, guestName, party.title as string)
    const messages = devices.map((dev) => ({
      to: dev.expo_push_token as string,
      title,
      body,
      data: { slug: party.guest_slug as string },
      sound: null,
      channelId: 'default',
    }))
    const reply = (await expoPost(send, SEND_URL, messages)) as { data?: ExpoTicket[] }
    const tickets = Array.isArray(reply.data) ? reply.data : []

    // Tickets come back in message order.
    const keep: { ticket_id: string; device_id: string }[] = []
    const dead: string[] = []
    tickets.forEach((t, i) => {
      const dev = devices[i]
      if (!dev) return
      if (t.status === 'ok' && typeof t.id === 'string') keep.push({ ticket_id: t.id, device_id: dev.id as string })
      else if (isDeadDevice(t)) dead.push(dev.id as string)
    })
    if (dead.length) await sb.from('host_devices').delete().in('id', dead)
    if (keep.length) {
      const { error } = await sb.from('push_tickets').insert(keep)
      if (error) reportError('push', 'saving push tickets failed', { err: error, throttle: 'push:tickets' })
    }

    try {
      await sweepReceipts(send)
    } catch (err) {
      reportError('push', 'receipt sweep failed', { err, throttle: 'push:sweep' })
    }
    return 'sent'
  } catch (err) {
    reportError('push', 'push send failed', { err, throttle: 'push:send' })
    return 'failed'
  }
}

/**
 * Check receipts for tickets older than 15 minutes (any host), at most 300 per call:
 * a DeviceNotRegistered receipt deletes its device. Checked tickets are forgotten,
 * and so is any ticket over a day old, whose receipt Expo no longer keeps. Devices
 * whose session has expired are deleted too. Throws on
 * an Expo or database failure; notifyHost catches and reports it.
 */
export async function sweepReceipts(deps: PushDeps = {}): Promise<{ checked: number; removed: number }> {
  const d = resolveDeps(deps)
  if (!d.accessToken) return { checked: 0, removed: 0 }
  const sb = supabaseServer()
  const now = Date.now()
  const dayAgo = new Date(now - TICKET_TTL_MS).toISOString()

  const { error: staleError } = await sb.from('push_tickets').delete().lt('created_at', dayAgo)
  if (staleError) throw staleError

  // A phone's address goes when its sign-in does: sign-out cascades (0033), and a
  // session that simply expired is cleaned up here (its device is never sent to).
  const { data: expired, error: expiredError } = await sb
    .from('host_devices')
    .select('id, host_sessions!inner(expires_at)')
    .lte('host_sessions.expires_at', new Date(now).toISOString())
    .limit(500)
  if (expiredError) throw expiredError
  if (expired?.length) {
    const { error: delExpired } = await sb.from('host_devices').delete().in('id', expired.map((r) => r.id as string))
    if (delExpired) throw delExpired
  }

  const { data: due, error } = await sb
    .from('push_tickets')
    .select('ticket_id, device_id')
    .lt('created_at', new Date(now - RECEIPT_AFTER_MS).toISOString())
    .order('created_at', { ascending: true })
    .limit(RECEIPT_BATCH)
  if (error) throw error
  if (!due?.length) return { checked: 0, removed: 0 }

  const ids = due.map((t) => t.ticket_id as string)
  const reply = (await expoPost({ fetch: d.fetch, accessToken: d.accessToken, timeoutMs: d.timeoutMs }, RECEIPTS_URL, { ids })) as {
    data?: Record<string, ExpoReceipt>
  }
  const receipts = reply.data ?? {}
  const dead = [...new Set(due.filter((t) => isDeadDevice(receipts[t.ticket_id as string])).map((t) => t.device_id as string))]
  if (dead.length) {
    const { error: delError } = await sb.from('host_devices').delete().in('id', dead)
    if (delError) throw delError
  }
  // A dead device's tickets went with it (cascade); this clears the rest.
  const { error: doneError } = await sb.from('push_tickets').delete().in('ticket_id', ids)
  if (doneError) throw doneError
  return { checked: ids.length, removed: dead.length }
}
