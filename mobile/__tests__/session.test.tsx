import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())

// /me answers only when the test releases it, so a late answer can be staged.
let mockRelease: Array<() => void> = []
let mockMe: { status: number | 'offline'; body: unknown } = { status: 200, body: { email: 'a@b.co', parties: [] } }
// Sign-out: what the server does, and the sessions it was asked to end.
let mockSignOut: 'ok' | 'offline' | 401 | 500 = 'ok'
const mockSignOutCalls: string[] = []
jest.mock('../src/api', () => {
  const actual = jest.requireActual('../src/api')
  const fake = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).endsWith('/auth/sign-out')) {
      mockSignOutCalls.push(String((init?.headers as Record<string, string>).authorization).replace('Bearer ', ''))
      if (mockSignOut === 'offline') throw new TypeError('Network request failed')
      if (mockSignOut === 'ok') return new Response('{"ok":true}', { status: 200 })
      return new Response(JSON.stringify({ error: 'x', message: 'x' }), { status: mockSignOut })
    }
    if (!String(url).endsWith('/me')) return new Response('{}', { status: 200 })
    const r = mockMe
    await new Promise<void>((resolve) => mockRelease.push(resolve))
    if (r.status === 'offline') throw new TypeError('Network request failed')
    return new Response(JSON.stringify(r.body), { status: r.status })
  }) as typeof fetch
  return { ...actual, api: actual.createApi('https://example.test', fake) }
})

import * as SecureStore from 'expo-secure-store'
import { getSession, setSession } from '../src/secure'
import { SessionProvider, useSession } from '../src/session'

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
const OLD = 'o'.repeat(43)
const NEW = 'n'.repeat(43)
const wrapper = ({ children }: { children: ReactNode }) => <SessionProvider>{children}</SessionProvider>
const releaseAll = async () => {
  await act(async () => {
    const r = mockRelease
    mockRelease = []
    r.forEach((f) => f())
  })
}

beforeEach(() => {
  store.clear()
  mockSignOut = 'ok'
  mockSignOutCalls.length = 0
  mockRelease = []
  mockMe = { status: 200, body: { email: 'a@b.co', parties: [] } }
})

test('expire(failed) leaves a newer session alone', async () => {
  await setSession(OLD)
  const { result } = await renderHook(() => useSession(), { wrapper })
  await waitFor(() => expect(mockRelease).toHaveLength(1))
  await releaseAll()
  await waitFor(() => expect(result.current.state.status).toBe('signedIn'))
  await setSession(NEW)
  await act(() => result.current.expire(OLD))
  expect(await getSession()).toBe(NEW)
  expect(result.current.state.status).toBe('signedIn')
  await act(() => result.current.expire(NEW))
  expect(await getSession()).toBeNull()
  expect(result.current.state.status).toBe('signedOut')
})

test('a /me answer that lands after sign-out does not sign back in', async () => {
  await setSession(OLD)
  const { result } = await renderHook(() => useSession(), { wrapper })
  await waitFor(() => expect(mockRelease).toHaveLength(1))
  await act(() => result.current.signOut())
  expect(result.current.state.status).toBe('signedOut')
  await releaseAll()
  expect(result.current.state.status).toBe('signedOut')
})

test("a late 401 for an old session doesn't clear a newer sign-in", async () => {
  await setSession(OLD)
  mockMe = { status: 401, body: { error: 'session_expired', message: 'x' } }
  const { result } = await renderHook(() => useSession(), { wrapper })
  await waitFor(() => expect(mockRelease).toHaveLength(1))
  mockMe = { status: 200, body: { email: 'new@b.co', parties: [] } }
  let signing: Promise<void> = Promise.resolve()
  await act(async () => {
    signing = result.current.signedIn({ session: NEW, email: 'new@b.co' } as never)
  })
  // Both /me calls are in flight: release the old 401 first, then the new one's 200.
  await waitFor(() => expect(mockRelease).toHaveLength(2))
  await releaseAll()
  await act(() => signing)
  expect(await getSession()).toBe(NEW)
  expect(result.current.state).toEqual({ status: 'signedIn', email: 'new@b.co', parties: [] })
})

// Signing out with no signal: the phone forgets the session at once, but the server
// still has it, so the phone keeps it aside and ends it on a later refresh.
describe('a sign-out the server never heard', () => {
  const PENDING = 'yp.signout.pending'
  const pending = () => JSON.parse(store.get(PENDING) ?? '[]') as string[]

  async function signedInThenOut() {
    await setSession(OLD)
    const hook = await renderHook(() => useSession(), { wrapper })
    await waitFor(() => expect(mockRelease).toHaveLength(1))
    await releaseAll()
    await waitFor(() => expect(hook.result.current.state.status).toBe('signedIn'))
    await act(() => hook.result.current.signOut())
    return hook
  }

  test('offline: signed out on the phone, and the session is kept to end later', async () => {
    mockSignOut = 'offline'
    const { result } = await signedInThenOut()
    expect(result.current.state.status).toBe('signedOut')
    expect(await getSession()).toBeNull()
    expect(pending()).toEqual([OLD])
  })

  test('the next refresh ends it on the server and forgets it', async () => {
    mockSignOut = 'offline'
    const { result } = await signedInThenOut()
    mockSignOut = 'ok'
    mockSignOutCalls.length = 0
    await act(() => result.current.refresh())
    await waitFor(() => expect(store.has(PENDING) ? pending() : []).toEqual([]))
    expect(mockSignOutCalls).toEqual([OLD])
  })

  test('a refresh that is still offline keeps it; a server error keeps it too', async () => {
    mockSignOut = 'offline'
    const { result } = await signedInThenOut()
    mockSignOutCalls.length = 0
    await act(() => result.current.refresh())
    await waitFor(() => expect(mockSignOutCalls).toEqual([OLD]))
    expect(pending()).toEqual([OLD])
    mockSignOut = 500
    await act(() => result.current.refresh())
    await waitFor(() => expect(mockSignOutCalls).toEqual([OLD, OLD]))
    expect(pending()).toEqual([OLD])
  })

  test('a 401 means the server has no such session: forgotten', async () => {
    mockSignOut = 'offline'
    const { result } = await signedInThenOut()
    mockSignOut = 401
    await act(() => result.current.refresh())
    await waitFor(() => expect(store.has(PENDING) ? pending() : []).toEqual([]))
  })

  test('a 401 at sign-out itself keeps nothing', async () => {
    mockSignOut = 401
    await signedInThenOut()
    expect(store.has(PENDING) ? pending() : []).toEqual([])
  })

  test('keeps at most five, the newest', async () => {
    const sessions = ['a', 'b', 'c', 'd', 'e', 'f'].map((c) => c.repeat(43))
    store.set(PENDING, JSON.stringify(sessions.slice(0, 5)))
    mockSignOut = 'offline'
    await setSession(sessions[5])
    const { result } = await renderHook(() => useSession(), { wrapper })
    await waitFor(() => expect(mockRelease).toHaveLength(1))
    await releaseAll()
    await act(() => result.current.signOut())
    await waitFor(() => expect(pending()).toEqual(sessions.slice(1)))
  })
})

// A /me that never got an answer (offline, 5xx) leaves the session in place but says
// nothing about the account's parties: null means "couldn't load", never "none".
describe('when /me gets no answer', () => {
  const PARTY = { guest_slug: 'abcdefghij', title: 'BBQ', starts_at: null, going_count: 0 }

  test('the parties are unknown (null), not an empty list', async () => {
    await setSession(OLD)
    mockMe = { status: 'offline', body: null }
    const { result } = await renderHook(() => useSession(), { wrapper })
    await waitFor(() => expect(mockRelease).toHaveLength(1))
    await releaseAll()
    await waitFor(() => expect(result.current.state.status).toBe('signedIn'))
    expect(result.current.state).toEqual({ status: 'signedIn', email: null, parties: null })
    expect(await getSession()).toBe(OLD)
  })

  test('a 5xx is the same', async () => {
    await setSession(OLD)
    mockMe = { status: 500, body: { error: 'x', message: 'x' } }
    const { result } = await renderHook(() => useSession(), { wrapper })
    await waitFor(() => expect(mockRelease).toHaveLength(1))
    await releaseAll()
    await waitFor(() => expect(result.current.state.status).toBe('signedIn'))
    expect(result.current.state).toMatchObject({ parties: null })
  })

  test('a list already shown is kept when a later refresh fails', async () => {
    await setSession(OLD)
    mockMe = { status: 200, body: { email: 'a@b.co', parties: [PARTY] } }
    const { result } = await renderHook(() => useSession(), { wrapper })
    await waitFor(() => expect(mockRelease).toHaveLength(1))
    await releaseAll()
    await waitFor(() => expect(result.current.state).toMatchObject({ parties: [PARTY] }))
    mockMe = { status: 'offline', body: null }
    let refreshing: Promise<void> = Promise.resolve()
    await act(async () => {
      refreshing = result.current.refresh()
    })
    await waitFor(() => expect(mockRelease).toHaveLength(1))
    await releaseAll()
    await act(() => refreshing)
    expect(result.current.state).toEqual({ status: 'signedIn', email: 'a@b.co', parties: [PARTY] })
  })

  test('a later answer replaces the unknown list', async () => {
    await setSession(OLD)
    mockMe = { status: 'offline', body: null }
    const { result } = await renderHook(() => useSession(), { wrapper })
    await waitFor(() => expect(mockRelease).toHaveLength(1))
    await releaseAll()
    await waitFor(() => expect(result.current.state).toMatchObject({ parties: null }))
    mockMe = { status: 200, body: { email: 'a@b.co', parties: [PARTY] } }
    let refreshing: Promise<void> = Promise.resolve()
    await act(async () => {
      refreshing = result.current.refresh()
    })
    await waitFor(() => expect(mockRelease).toHaveLength(1))
    await releaseAll()
    await act(() => refreshing)
    expect(result.current.state).toEqual({ status: 'signedIn', email: 'a@b.co', parties: [PARTY] })
  })
})

// Start-up: a secure-storage read that throws must not become an unhandled rejection
// or leave the app on its spinner.
describe('when the stored session cannot be read', () => {
  test('refresh resolves, and the app is not left loading', async () => {
    const spy = jest.spyOn(SecureStore, 'getItemAsync').mockRejectedValue(new Error('keychain locked'))
    try {
      const { result } = await renderHook(() => useSession(), { wrapper })
      await waitFor(() => expect(result.current.state.status).toBe('signedOut'))
      await expect(result.current.refresh()).resolves.toBeUndefined()
    } finally {
      spy.mockRestore()
    }
  })
})
