import { describe, it, expect, afterAll, beforeAll, beforeEach, vi } from 'vitest'
import { randomBytes } from 'node:crypto'
import { createSession, hashToken } from '@/lib/host-auth'
import { notifyHost, sweepReceipts } from '@/lib/push'
import { dbDescribe, newHost as makeHost, newParty as makeParty, rnd, sb } from './app-helpers'

// Everything this file creates is deleted when it finishes: a host takes its
// sessions, devices and their push tickets with it (all cascade).
const made = { hosts: [] as string[], parties: [] as string[] }
const newHost = async () => {
  const host = await makeHost()
  made.hosts.push(host.id)
  return host
}
const newParty = async (ownerId: string | null = null) => {
  const party = await makeParty(ownerId)
  made.parties.push(party.id)
  return party
}
afterAll(async () => {
  if (made.parties.length) await sb.from('parties').delete().in('id', made.parties)
  if (made.hosts.length) await sb.from('hosts').delete().in('id', made.hosts)
})

// notifyHost against the real database, with Expo replaced by a recording fetch
// (an input to the code under test, injected through PushDeps).
const SEND = 'https://exp.host/--/api/v2/push/send'
const RECEIPTS = 'https://exp.host/--/api/v2/push/getReceipts'

type Call = { url: string; init: RequestInit; body: unknown }
function fakeExpo(reply: (url: string, body: unknown) => unknown, status = 200) {
  const calls: Call[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    calls.push({ url, init, body })
    return new Response(JSON.stringify(reply(url, body)), { status, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof globalThis.fetch
  return { calls, fetch }
}
// Tickets for every message in order; receipts empty unless overridden.
const okTickets = (url: string, body: unknown) =>
  url === SEND ? { data: (body as unknown[]).map(() => ({ status: 'ok', id: 'tk-' + rnd(12) })) } : { data: {} }

const token = () => `ExponentPushToken[${rnd(20)}]`

async function addDevice(hostId: string, opts: { enabled?: boolean; expired?: boolean } = {}) {
  const raw = await createSession(hostId)
  const { data: s } = await sb.from('host_sessions').select('id').eq('token_hash', hashToken(raw)).single()
  if (opts.expired) await sb.from('host_sessions').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('id', s!.id)
  const t = token()
  const { data, error } = await sb
    .from('host_devices')
    .insert({ host_id: hostId, session_id: s!.id, expo_push_token: t, platform: 'ios', enabled: opts.enabled ?? true })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, token: t }
}

async function ownedParty() {
  const host = await newHost()
  const party = await newParty(host.id)
  await sb.from('parties').update({ title: "Sophie's 30th" }).eq('id', party.id)
  return { host, party }
}

const deps = (fetch: typeof globalThis.fetch) => ({ fetch, accessToken: 'expo-test-token' })

dbDescribe('notifyHost', () => {
  let errors: { mock: { calls: unknown[][] }; mockRestore: () => void } | undefined
  beforeEach(() => {
    errors?.mockRestore()
    errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('is inert without an access token', async () => {
    const { host, party } = await ownedParty()
    await addDevice(host.id)
    const expo = fakeExpo(okTickets)
    expect(await notifyHost(party.id, 'rsvp_yes', 'Sam', { fetch: expo.fetch, accessToken: null })).toBe('inert')
    expect(expo.calls).toEqual([])
  })

  it("sends to the owner's live, enabled devices only, and keeps the tickets", async () => {
    const { host, party } = await ownedParty()
    const a = await addDevice(host.id)
    const b = await addDevice(host.id)
    await addDevice(host.id, { enabled: false })
    await addDevice(host.id, { expired: true })
    const other = await newHost()
    await addDevice(other.id)
    const expo = fakeExpo(okTickets)

    expect(await notifyHost(party.id, 'rsvp_yes', 'Sam', deps(expo.fetch))).toBe('sent')
    const send = expo.calls.filter((c) => c.url === SEND)
    expect(send).toHaveLength(1)
    expect((send[0].init.headers as Record<string, string>).authorization).toBe('Bearer expo-test-token')
    const msgs = send[0].body as { to: string; title: string; body: string; data: unknown; sound: unknown; channelId: string }[]
    expect(msgs.map((m) => m.to).sort()).toEqual([a.token, b.token].sort())
    for (const m of msgs) {
      expect(m).toMatchObject({ title: "Sophie's 30th", body: 'Sam is coming', data: { slug: party.slug }, sound: null, channelId: 'default' })
    }
    const { data: tickets } = await sb.from('push_tickets').select('device_id').in('device_id', [a.id, b.id])
    expect(tickets).toHaveLength(2)
  })

  it('does nothing for an unowned party or an owner with no devices', async () => {
    const unowned = await newParty()
    const expo = fakeExpo(okTickets)
    expect(await notifyHost(unowned.id, 'song', 'Sam', deps(expo.fetch))).toBe('no_devices')
    const { party } = await ownedParty()
    expect(await notifyHost(party.id, 'song', 'Sam', deps(expo.fetch))).toBe('no_devices')
    expect(expo.calls).toEqual([])
  })

  it('deletes a device whose ticket says DeviceNotRegistered', async () => {
    const { host, party } = await ownedParty()
    const dead = await addDevice(host.id)
    const expo = fakeExpo((url) =>
      url === SEND ? { data: [{ status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }] } : { data: {} },
    )
    expect(await notifyHost(party.id, 'song', 'Sam', deps(expo.fetch))).toBe('sent')
    expect((await sb.from('host_devices').select('id').eq('id', dead.id)).data).toEqual([])
  })

  it('stops after 20 pushes an hour for one party', async () => {
    const { host, party } = await ownedParty()
    await addDevice(host.id)
    const expo = fakeExpo(okTickets)
    for (let i = 0; i < 20; i++) expect(await notifyHost(party.id, 'song', 'Sam', deps(expo.fetch))).toBe('sent')
    const before = expo.calls.length
    expect(await notifyHost(party.id, 'song', 'Sam', deps(expo.fetch))).toBe('throttled')
    expect(expo.calls.length).toBe(before)
  })

  it('does not spend the throttle when there is nobody to tell', async () => {
    const { host, party } = await ownedParty()
    const expo = fakeExpo(okTickets)
    for (let i = 0; i < 25; i++) await notifyHost(party.id, 'song', 'Sam', deps(expo.fetch))
    await addDevice(host.id)
    expect(await notifyHost(party.id, 'song', 'Sam', deps(expo.fetch))).toBe('sent')
  })

  it('reports and swallows an Expo outage', async () => {
    const { host, party } = await ownedParty()
    await addDevice(host.id)
    const down = fakeExpo(() => ({ errors: [{ message: 'down' }] }), 500)
    expect(await notifyHost(party.id, 'song', 'Sam', deps(down.fetch))).toBe('failed')
    const thrown = (async () => {
      throw new Error('network')
    }) as unknown as typeof globalThis.fetch
    expect(await notifyHost(party.id, 'song', 'Sam', deps(thrown))).toBe('failed')
    expect(errors!.mock.calls.some((c: unknown[]) => String(c[1]) === 'push' || String(c[0]).includes('push'))).toBe(true)
  })
})

dbDescribe('notifyHost time limit', () => {
  it('gives up on an Expo that never answers', async () => {
    const { host, party } = await ownedParty()
    await addDevice(host.id)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const hang = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      })) as unknown as typeof globalThis.fetch
    const started = Date.now()
    try {
      expect(await notifyHost(party.id, 'song', 'Sam', { fetch: hang, accessToken: 'x', timeoutMs: 50 })).toBe('failed')
    } finally {
      errors.mockRestore()
    }
    expect(Date.now() - started).toBeLessThan(2000)
  })
})

dbDescribe('sweepReceipts', () => {
  beforeAll(async () => {
    // The sweep is global: it takes the oldest 300 tickets past 15 minutes, whoever's
    // they are, so these tests need there to be none but their own. Fresh tickets
    // (another file's notifyHost running alongside) aren't due, and are left alone.
    await sb.from('push_tickets').delete().lt('created_at', new Date(Date.now() - 15 * 60_000).toISOString())
  })

  it('checks tickets over 15 minutes old, drops dead devices, and forgets day-old tickets', async () => {
    const { host } = await ownedParty()
    const dead = await addDevice(host.id)
    const live = await addDevice(host.id)
    const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
    const id = () => 'tk-' + randomBytes(6).toString('hex')
    const old = id()
    const oldLive = id()
    const fresh = id()
    const stale = id()
    await sb.from('push_tickets').insert([
      { ticket_id: old, device_id: dead.id, created_at: ago(20) },
      { ticket_id: oldLive, device_id: live.id, created_at: ago(20) },
      { ticket_id: fresh, device_id: live.id, created_at: ago(1) },
      { ticket_id: stale, device_id: live.id, created_at: ago(25 * 60) },
    ])
    const expo = fakeExpo((url, body) => {
      expect(url).toBe(RECEIPTS)
      const ids = (body as { ids: string[] }).ids
      return {
        data: Object.fromEntries(
          ids.map((i) => [i, i === old ? { status: 'error', details: { error: 'DeviceNotRegistered' } } : { status: 'ok' }]),
        ),
      }
    })

    expect(await sweepReceipts(deps(expo.fetch))).toEqual({ checked: 2, removed: 1 })
    const asked = (expo.calls[0].body as { ids: string[] }).ids.sort()
    expect(asked).toEqual([old, oldLive].sort())
    expect((await sb.from('host_devices').select('id').eq('id', dead.id)).data).toEqual([])
    const { data: left } = await sb.from('push_tickets').select('ticket_id').in('ticket_id', [old, oldLive, fresh, stale])
    expect(left!.map((r) => r.ticket_id)).toEqual([fresh])
  })

  // The privacy page says a phone's address goes when its sign-in does. Sign-out
  // cascades; a session that simply expires is cleaned up here.
  it('forgets devices whose session has expired', async () => {
    const { host } = await ownedParty()
    const expired = await addDevice(host.id, { expired: true })
    const live = await addDevice(host.id)
    await sweepReceipts(deps(fakeExpo(() => ({ data: {} })).fetch))
    expect((await sb.from('host_devices').select('id').eq('id', expired.id)).data).toEqual([])
    expect((await sb.from('host_devices').select('id').eq('id', live.id)).data).toHaveLength(1)
  })

  it('asks for at most 300 receipts at a time', async () => {
    const { host } = await ownedParty()
    const d = await addDevice(host.id)
    const ago = new Date(Date.now() - 20 * 60_000).toISOString()
    await sb.from('push_tickets').insert(Array.from({ length: 310 }, () => ({ ticket_id: 'tk-' + randomBytes(8).toString('hex'), device_id: d.id, created_at: ago })))
    const expo = fakeExpo(() => ({ data: {} }))
    await sweepReceipts(deps(expo.fetch))
    expect((expo.calls[0].body as { ids: string[] }).ids).toHaveLength(300)
  })
})
