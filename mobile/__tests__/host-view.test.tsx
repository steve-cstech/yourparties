import { renderHook, waitFor, act } from '@testing-library/react-native'
import type { ReactNode } from 'react'

jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())

type Call = { url: string; init: RequestInit }
const mockCalls: Call[] = []
type Reply = { status?: number; body: unknown }
let mockHandler: (c: Call) => Reply | Promise<Reply> = () => ({ body: {} })
jest.mock('../src/api', () => {
  const actual = jest.requireActual('../src/api')
  const fake = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} }
    mockCalls.push(call)
    const r = await mockHandler(call)
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 })
  }) as typeof fetch
  return { ...actual, api: actual.createApi('https://example.test', fake) }
})

import * as SecureStore from 'expo-secure-store'
import { hostViewFixture } from '../test-utils/host-view-fixture'
import { useHostView } from '../src/host-view'
import { getSession, saveHostLink, setSession } from '../src/secure'
import { SessionProvider } from '../src/session'

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
const SLUG = 'abcdefghij'
const TOKEN = 'h'.repeat(43)
const SESSION = 's'.repeat(43)
const wrapper = ({ children }: { children: ReactNode }) => <SessionProvider>{children}</SessionProvider>
const isView = (c: Call) => c.url.endsWith('/host') && (c.init.method ?? 'GET') === 'GET'
const headers = (c: Call) => c.init.headers as Record<string, string>

beforeEach(async () => {
  store.clear()
  mockCalls.length = 0
  mockHandler = (c) => (isView(c) ? { body: hostViewFixture() } : { body: { ok: true } })
  await saveHostLink({ slug: SLUG, hostToken: TOKEN })
})

test('loads the view with the held link and session, and reloads after an op', async () => {
  await setSession(SESSION)
  const { result } = await renderHook(() => useHostView(SLUG), { wrapper })
  await waitFor(() => expect(result.current.view?.details.title).toBe('Summer BBQ'))
  const first = mockCalls.find(isView)!
  expect(headers(first)['x-host-token']).toBe(TOKEN)
  expect(headers(first).authorization).toBe(`Bearer ${SESSION}`)
  mockCalls.length = 0
  let msg: string | null = 'x'
  await act(async () => {
    msg = await result.current.run('songs/delete', { song_id: 's1' })
  })
  expect(msg).toBeNull()
  expect(mockCalls[0].url).toMatch(/\/host\/songs\/delete$/)
  expect(JSON.parse(String(mockCalls[0].init.body))).toEqual({ song_id: 's1' })
  expect(isView(mockCalls[1])).toBe(true)
})

test('an expired session signs out and the view still loads with the link', async () => {
  await setSession(SESSION)
  mockHandler = (c) =>
    isView(c) && headers(c).authorization
      ? { status: 401, body: { error: 'session_expired', message: 'Sign in again' } }
      : { body: hostViewFixture() }
  const { result } = await renderHook(() => useHostView(SLUG), { wrapper })
  await waitFor(() => expect(result.current.view).not.toBeNull())
  expect(await getSession()).toBeNull()
  expect(result.current.error).toBeNull()
})

test('a refused op returns its message and leaves the view in place', async () => {
  const { result } = await renderHook(() => useHostView(SLUG), { wrapper })
  await waitFor(() => expect(result.current.view).not.toBeNull())
  mockHandler = (c) =>
    isView(c) ? { body: hostViewFixture() } : { status: 400, body: { error: 'rejected', message: 'That name is taken.' } }
  const before = mockCalls.length
  let msg: string | null = null
  await act(async () => {
    msg = await result.current.run('items', { name: 'Ice' })
  })
  expect(msg).toBe('That name is taken.')
  expect(mockCalls.length).toBe(before + 1)
  expect(result.current.view?.details.title).toBe('Summer BBQ')
})

test('a 403 on load says it is not manageable on this phone', async () => {
  mockHandler = () => ({ status: 403, body: { error: 'forbidden', message: 'No' } })
  const { result } = await renderHook(() => useHostView(SLUG), { wrapper })
  await waitFor(() => expect(result.current.error).toBe("You can't manage this party on this phone. Open its host link here."))
})

test('a session-only party whose session expired asks to sign in again, not for a host link', async () => {
  store.clear()
  await setSession(SESSION)
  mockHandler = () => ({
    status: 401,
    body: { error: 'session_expired', message: 'Your sign-in has expired. Please sign in again.' },
  })
  const { result } = await renderHook(() => useHostView(SLUG), { wrapper })
  await waitFor(() => expect(result.current.error).toBe('Your sign-in has expired. Please sign in again.'))
  expect(await getSession()).toBeNull()
})

test("a successful op's notice is shown until the next op", async () => {
  const { result } = await renderHook(() => useHostView(SLUG), { wrapper })
  await waitFor(() => expect(result.current.view).not.toBeNull())
  mockHandler = (c) =>
    isView(c) ? { body: hostViewFixture() } : { body: { ok: true, notice: 'Removed. One thing to know.' } }
  await act(async () => {
    await result.current.run('guests/remove', { rsvp_id: 'r1' })
  })
  expect(result.current.notice).toBe('Removed. One thing to know.')
  mockHandler = (c) => (isView(c) ? { body: hostViewFixture() } : { body: { ok: true } })
  await act(async () => {
    await result.current.run('songs/delete', { song_id: 's1' })
  })
  expect(result.current.notice).toBeNull()
})

// Reloads can overlap (a foreground refresh while an op's own reload is in flight,
// e.g. back from Android's photo picker during a cover upload). Only the newest
// one may land, or a slow older answer would show the view from before the op.
test('a reload answered after a newer one is dropped', async () => {
  const { result } = await renderHook(() => useHostView(SLUG), { wrapper })
  await waitFor(() => expect(result.current.view?.details.title).toBe('Summer BBQ'))
  let releaseOld: (r: Reply) => void = () => {}
  let n = 0
  mockHandler = (c) => {
    if (!isView(c)) return { body: { ok: true } }
    n += 1
    if (n === 1) return new Promise<Reply>((res) => (releaseOld = res))
    const v = hostViewFixture()
    return { body: { ...v, details: { ...v.details, title: 'New' } } }
  }
  let first: Promise<void> = Promise.resolve()
  await act(async () => {
    first = result.current.reload()
    await result.current.reload()
  })
  expect(result.current.view?.details.title).toBe('New')
  const v = hostViewFixture()
  await act(async () => {
    releaseOld({ body: { ...v, details: { ...v.details, title: 'Old' } } })
    await first
  })
  expect(result.current.view?.details.title).toBe('New')
})

// A background refresh (coming back to the app) is not something the host did: if
// it fails while a view is showing (the network often isn't up yet), keep the view
// quietly. A failure with nothing shown, or an ordinary reload, still reports.
test('a quiet reload that fails keeps the view and reports nothing', async () => {
  const { result } = await renderHook(() => useHostView(SLUG), { wrapper })
  await waitFor(() => expect(result.current.view?.details.title).toBe('Summer BBQ'))
  mockHandler = (c) => (isView(c) ? { status: 500, body: { error: 'server_error', message: 'Boom' } } : { body: { ok: true } })
  await act(async () => {
    await result.current.reload({ quiet: true })
  })
  expect(result.current.error).toBeNull()
  expect(result.current.view?.details.title).toBe('Summer BBQ')
  await act(async () => {
    await result.current.reload()
  })
  expect(result.current.error).not.toBeNull()
})

// A link that opens the app can carry any party address. A malformed one (a slash,
// a "..", a repeated parameter) never becomes a request carrying the sign-in.
test.each([['../me'], ['a/b'], ['x?y=1'], [''], [['abcdefghij', 'kkkkkkkkkk']]])(
  'a malformed party address %p sends nothing and is marked not a link',
  async (slug) => {
    await setSession(SESSION)
    const { result } = await renderHook(() => useHostView(slug as string), { wrapper })
    expect(result.current.invalid).toBe(true)
    let msg: string | null = null
    await act(async () => {
      msg = await result.current.run('songs/delete', { song_id: 's1' })
      await result.current.reload()
    })
    expect(msg).toBeTruthy()
    // /me (the session check) may go out; nothing about a party does.
    expect(mockCalls.filter((c) => c.url.includes('/parties'))).toEqual([])
    expect(result.current.view).toBeNull()
  },
)
