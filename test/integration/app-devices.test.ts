import { describe, it, expect } from 'vitest'
import { createSession, hashToken } from '@/lib/host-auth'
import { notifyHost } from '@/lib/push'
import { POST as register, PATCH as setEnabled } from '@/app/api/app/v1/devices/route'
import { POST as signOut } from '@/app/api/app/v1/auth/sign-out/route'
import { bearer, ctx, dbDescribe, newHost, newParty, request, rnd, sb } from './app-helpers'

const PATH = '/api/app/v1/devices'
const pushToken = () => `ExponentPushToken[${rnd(20)}]`

async function signedIn() {
  const host = await newHost()
  const session = await createSession(host.id)
  const { data } = await sb.from('host_sessions').select('id').eq('token_hash', hashToken(session)).single()
  return { host, session, sessionId: data!.id as string }
}
const deviceRow = async (t: string) =>
  (await sb.from('host_devices').select('host_id, session_id, enabled, platform').eq('expo_push_token', t).maybeSingle()).data

const post = (session: string | null, body: unknown) =>
  register(request(PATH, { headers: session ? bearer(session) : {}, body }), ctx)
const patch = (session: string, body: unknown) =>
  setEnabled(request(PATH, { method: 'PATCH', headers: bearer(session), body }), ctx)

dbDescribe('the app device endpoints', () => {
  it('registers a device to the signed-in host and this session', async () => {
    const a = await signedIn()
    const t = pushToken()
    const res = await post(a.session, { expo_push_token: t, platform: 'ios' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ enabled: true })
    expect(await deviceRow(t)).toEqual({ host_id: a.host.id, session_id: a.sessionId, enabled: true, platform: 'ios' })
  })

  it("keeps the host's off switch when the same host registers again from a new session", async () => {
    const a = await signedIn()
    const t = pushToken()
    await post(a.session, { expo_push_token: t, platform: 'android' })
    expect(await (await patch(a.session, { expo_push_token: t, enabled: false })).json()).toEqual({ enabled: false })
    const again = await createSession(a.host.id)
    const res = await post(again, { expo_push_token: t, platform: 'android' })
    expect(await res.json()).toEqual({ enabled: false })
    const { data: s } = await sb.from('host_sessions').select('id').eq('token_hash', hashToken(again)).single()
    expect((await deviceRow(t))!.session_id).toBe(s!.id)
  })

  it('moves a shared phone to whoever registered it last', async () => {
    const a = await signedIn()
    const b = await signedIn()
    const t = pushToken()
    await post(a.session, { expo_push_token: t, platform: 'ios' })
    await patch(a.session, { expo_push_token: t, enabled: false })
    expect(await (await post(b.session, { expo_push_token: t, platform: 'ios' })).json()).toEqual({ enabled: true })
    expect(await deviceRow(t)).toMatchObject({ host_id: b.host.id, session_id: b.sessionId, enabled: true })

    // A's party no longer reaches the phone.
    const party = await newParty(a.host.id)
    const sent: string[] = []
    const fetch = (async (_url: string, init: RequestInit) => {
      for (const m of JSON.parse(String(init.body)) as { to: string }[]) sent.push(m.to)
      return Response.json({ data: [] })
    }) as unknown as typeof globalThis.fetch
    expect(await notifyHost(party.id, 'song', 'Sam', { fetch, accessToken: 'x' })).toBe('no_devices')
    expect(sent).toEqual([])
  })

  it("only switches the caller's own device", async () => {
    const a = await signedIn()
    const b = await signedIn()
    const t = pushToken()
    await post(a.session, { expo_push_token: t, platform: 'ios' })
    const res = await patch(b.session, { expo_push_token: t, enabled: false })
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('not_found')
    expect((await deviceRow(t))!.enabled).toBe(true)
  })

  it('refuses a missing session, a bad body or a non-JSON body', async () => {
    const a = await signedIn()
    const noSession = await post(null, { expo_push_token: pushToken(), platform: 'ios' })
    expect(noSession.status).toBe(401)
    expect((await noSession.json()).error).toBe('signed_out')
    for (const body of [
      { expo_push_token: 'not-a-token', platform: 'ios' },
      { expo_push_token: pushToken(), platform: 'web' },
      { expo_push_token: pushToken(), platform: 'ios', extra: 1 },
    ]) {
      expect((await post(a.session, body)).status).toBe(400)
    }
    const text = await register(
      new Request(`http://localhost${PATH}`, { method: 'POST', headers: { ...bearer(a.session), 'content-type': 'text/plain' }, body: '{}' }),
      ctx,
    )
    expect(text.status).toBe(415)
  })

  it('forgets the device when that session signs out', async () => {
    const a = await signedIn()
    const t = pushToken()
    await post(a.session, { expo_push_token: t, platform: 'ios' })
    await signOut(request('/api/app/v1/auth/sign-out', { method: 'POST', headers: bearer(a.session) }), ctx)
    expect(await deviceRow(t)).toBeNull()
  })
})

describe('device token shape', () => {
  it('accepts both Expo prefixes', async () => {
    const { expoPushTokenField } = await import('@/lib/validation')
    expect(expoPushTokenField.safeParse('ExpoPushToken[abc_DEF-123]').success).toBe(true)
    expect(expoPushTokenField.safeParse('ExponentPushToken[abc]').success).toBe(true)
    expect(expoPushTokenField.safeParse('ExponentPushToken[]').success).toBe(false)
    expect(expoPushTokenField.safeParse('ExponentPushToken[a b]').success).toBe(false)
  })
})
