import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { Alert, AppState } from 'react-native'
import * as WebBrowser from 'expo-web-browser'

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'dismiss' })) }))

jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())
jest.mock('expo-router', () => {
  const React = require('react')
  const { Pressable } = require('react-native')
  return {
    router: { push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() },
    useFocusEffect: (cb: () => void) => React.useEffect(cb, []),
    Link: ({ children }: { children: unknown }) => children,
  }
})

type Call = { url: string; init: RequestInit }
const mockCalls: Call[] = []
let mockRoutes: Record<string, { status?: number; body: unknown }> = {}
// /me with no signal at all.
let mockMeOffline = false
jest.mock('../src/api', () => {
  const actual = jest.requireActual('../src/api')
  const fake = (async (url: RequestInfo | URL, init?: RequestInit) => {
    mockCalls.push({ url: String(url), init: init ?? {} })
    if (mockMeOffline && String(url).endsWith('/me')) throw new TypeError('Network request failed')
    const hit = Object.entries(mockRoutes).find(([path]) => String(url).endsWith(path))
    return new Response(JSON.stringify(hit?.[1].body ?? {}), { status: hit?.[1].status ?? 200 })
  }) as typeof fetch
  return { ...actual, api: actual.createApi('https://example.test', fake) }
})

import { SafeAreaProvider } from 'react-native-safe-area-context'
import * as SecureStore from 'expo-secure-store'
import MyParties from '../app/index'
import { getHostLinks, saveHostLink, setSession } from '../src/secure'
import { SessionProvider } from '../src/session'
import { SITE_URL } from '../src/config'

const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
const SESSION = 's'.repeat(43)
const TOKEN = 'h'.repeat(43)

beforeEach(() => {
  store.clear()
  mockCalls.length = 0
  mockRoutes = {}
  mockMeOffline = false
})

const ui = (
  <SafeAreaProvider initialMetrics={metrics}><SessionProvider>
    <MyParties />
  </SessionProvider></SafeAreaProvider>
)

test('lists owned parties and offers Create a party and Account when signed in', async () => {
  await setSession(SESSION)
  mockRoutes['/me'] = {
    body: {
      email: 'a@b.co',
      parties: [
        { title: 'Garden bash', guest_slug: 'aaaa', starts_at: '2026-12-01T10:00:00Z', going_count: 3, open_items: 0, photo_count: 0 },
        { title: 'Quiet one', guest_slug: 'bbbb', starts_at: null, going_count: 0, open_items: 0, photo_count: 0 },
      ],
    },
  }
  await render(ui)
  expect(await screen.findByRole('link', { name: 'Garden bash' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Quiet one' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Create a party' })).toBeTruthy()
  expect(await screen.findByRole('link', { name: 'Account' })).toBeTruthy()
})

test('offers Sign in when signed out', async () => {
  await render(ui)
  expect(await screen.findByRole('link', { name: 'Sign in' })).toBeTruthy()
  expect(await screen.findByText('No parties yet. Create one, or open a host link on this phone.')).toBeTruthy()
})

test('a held link not in the account appears and loads its title from the host view', async () => {
  await saveHostLink({ slug: 'cccc', hostToken: TOKEN })
  mockRoutes['/parties/cccc/host'] = { body: { details: { title: 'Held party' }, whenLabel: 'Sat 5 Dec' } }
  await render(ui)
  expect(await screen.findByRole('link', { name: 'Held party' })).toBeTruthy()
  expect(await screen.findByText('Sat 5 Dec')).toBeTruthy()
})

// A link opened while the app was closed is saved while My parties sits unseen under
// it (the root layout's anchor). It must pick the link up then, not only when it
// comes back into view, or going back shows "No parties yet" for a moment.
test('a link saved while My parties is already up appears without coming back into view', async () => {
  mockRoutes['/parties/cccc/host'] = { body: { details: { title: 'Held party' }, whenLabel: 'Sat 5 Dec' } }
  await render(ui)
  expect(await screen.findByText(/No parties yet/)).toBeTruthy()
  await act(async () => saveHostLink({ slug: 'cccc', hostToken: TOKEN }))
  expect(await screen.findByRole('link', { name: 'Held party' })).toBeTruthy()
  expect(screen.queryByText(/No parties yet/)).toBeNull()
})

test('a held party whose guests are voting on the date says Date to be decided', async () => {
  await saveHostLink({ slug: 'cccc', hostToken: TOKEN })
  mockRoutes['/parties/cccc/host'] = { body: { details: { title: 'Held party' }, whenLabel: null, dateVote: { state: 'open' } } }
  await render(ui)
  expect(await screen.findByRole('link', { name: 'Held party' })).toBeTruthy()
  expect(await screen.findByText('Date to be decided')).toBeTruthy()
})

test('a held link the server no longer accepts can be removed from this phone', async () => {
  await saveHostLink({ slug: 'cccc', hostToken: TOKEN })
  await saveHostLink({ slug: 'dddd', hostToken: 'k'.repeat(43) })
  mockRoutes['/parties/cccc/host'] = { status: 403, body: { error: 'forbidden', message: 'No' } }
  mockRoutes['/parties/dddd/host'] = { status: 500, body: { error: 'server', message: 'Oops' } }
  const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.at(-1)?.onPress?.())
  await render(ui)
  // Only the refused one offers removal; a server error may be passing.
  const remove = await screen.findAllByRole('button', { name: 'Remove from this phone' })
  expect(remove).toHaveLength(1)
  expect(await screen.findAllByText("Can't load this party")).toHaveLength(2)
  await fireEvent.press(remove[0])
  expect(alert).toHaveBeenCalledWith('Remove from this phone?', expect.any(String), expect.any(Array))
  await waitFor(async () => expect((await getHostLinks()).map((l) => l.slug)).toEqual(['dddd']))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove from this phone' })).toBeNull())
})

test('returning to the app re-reads the account parties, throttled', async () => {
  const listeners: ((s: string) => void)[] = []
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, fn) => {
    const f = fn as (s: string) => void
    listeners.push(f)
    return { remove: () => void listeners.splice(listeners.indexOf(f), 1) } as ReturnType<typeof AppState.addEventListener>
  })
  const send = (...states: string[]) => act(async () => states.forEach((s) => [...listeners].forEach((fn) => fn(s))))
  // The real clock (so waitFor can still time out), moved on by hand.
  const real = Date.now
  let now = 0
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => real() + now)
  await setSession(SESSION)
  mockRoutes['/me'] = { body: { email: 'a@b.co', parties: [] } }
  await render(ui)
  await screen.findByRole('link', { name: 'Account' })
  const meCalls = () => mockCalls.filter((c) => c.url.endsWith('/me')).length
  const first = meCalls()
  now += 3_000
  await send('background', 'active')
  expect(meCalls()).toBe(first)
  now += 20_000
  await send('background', 'active')
  await waitFor(() => expect(meCalls()).toBe(first + 1))
  clock.mockRestore()
  jest.restoreAllMocks()
})

test('privacy and terms are reachable signed out', async () => {
  await render(ui)
  await fireEvent.press(await screen.findByRole('link', { name: 'Privacy' }))
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(`${SITE_URL}/privacy`)
  await fireEvent.press(screen.getByRole('link', { name: 'Terms' }))
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(`${SITE_URL}/terms`)
})

// /me gets no answer (offline, a server error): the account's parties are unknown,
// which the screen says rather than claiming there are none.
const UNKNOWN = "Couldn't load your account's parties. Pull down to try again."

test("offline, the account's parties are unknown: it says so instead of 'No parties yet'", async () => {
  await setSession(SESSION)
  mockMeOffline = true
  await render(ui)
  expect(await screen.findByText(UNKNOWN)).toBeTruthy()
  expect(screen.queryByText(/No parties yet/)).toBeNull()
  // The session stays, so Account is still offered.
  expect(screen.getByRole('link', { name: 'Account' })).toBeTruthy()
})

test('offline, the held links still list, under the unknown line', async () => {
  await setSession(SESSION)
  mockMeOffline = true
  await saveHostLink({ slug: 'cccc', hostToken: TOKEN })
  mockRoutes['/parties/cccc/host'] = { body: { details: { title: 'Held party' }, whenLabel: 'Sat 5 Dec' } }
  await render(ui)
  expect(await screen.findByRole('link', { name: 'Held party' })).toBeTruthy()
  expect(screen.getByText(UNKNOWN)).toBeTruthy()
})

test('a signed-in account with no parties still says No parties yet, and a signed-out phone never shows the unknown line', async () => {
  await setSession(SESSION)
  mockRoutes['/me'] = { body: { email: 'a@b.co', parties: [] } }
  await render(ui)
  expect(await screen.findByText(/No parties yet/)).toBeTruthy()
  expect(screen.queryByText(UNKNOWN)).toBeNull()
})

test('a pull while offline ends the spinner and keeps the unknown line', async () => {
  await setSession(SESSION)
  mockMeOffline = true
  await render(ui)
  await screen.findByText(UNKNOWN)
  await fireEvent(screen.getByTestId('parties-list'), 'refresh')
  await waitFor(() => expect(mockCalls.filter((c) => c.url.endsWith('/me')).length).toBeGreaterThan(1))
  await waitFor(() => expect(screen.getByTestId('parties-list').props.refreshControl.props.refreshing).toBe(false))
  expect(screen.getByText(UNKNOWN)).toBeTruthy()
})

// A held party that couldn't be read ("Can't load this party") is tried again by a
// pull, or by coming back to the app, not only after the app is reopened.
test("a held party that couldn't load loads after a pull once the server answers", async () => {
  await saveHostLink({ slug: 'cccc', hostToken: TOKEN })
  mockRoutes['/parties/cccc/host'] = { status: 500, body: { error: 'server', message: 'Oops' } }
  await render(ui)
  expect(await screen.findByText("Can't load this party")).toBeTruthy()
  mockRoutes['/parties/cccc/host'] = { body: { details: { title: 'Held party' }, whenLabel: 'Sat 5 Dec' } }
  await fireEvent(screen.getByTestId('parties-list'), 'refresh')
  expect(await screen.findByRole('link', { name: 'Held party' })).toBeTruthy()
  expect(screen.queryByText("Can't load this party")).toBeNull()
})

test('a pull keeps a held party that did load on screen while it re-reads', async () => {
  await saveHostLink({ slug: 'cccc', hostToken: TOKEN })
  mockRoutes['/parties/cccc/host'] = { body: { details: { title: 'Held party' }, whenLabel: 'Sat 5 Dec' } }
  await render(ui)
  expect(await screen.findByRole('link', { name: 'Held party' })).toBeTruthy()
  // The server hiccups on the re-read: the title that was read stays.
  mockRoutes['/parties/cccc/host'] = { status: 500, body: { error: 'server', message: 'Oops' } }
  const reads = () => mockCalls.filter((c) => c.url.endsWith('/parties/cccc/host')).length
  const before = reads()
  await fireEvent(screen.getByTestId('parties-list'), 'refresh')
  await waitFor(() => expect(reads()).toBe(before + 1))
  expect(screen.getByRole('link', { name: 'Held party' })).toBeTruthy()
  expect(screen.queryByText("Can't load this party")).toBeNull()
})

test('a pull that fails for a passing reason keeps the offer to remove a link the server refused', async () => {
  await saveHostLink({ slug: 'cccc', hostToken: TOKEN })
  mockRoutes['/parties/cccc/host'] = { status: 404, body: { error: 'not_found', message: 'Gone' } }
  await render(ui)
  expect(await screen.findByRole('button', { name: 'Remove from this phone' })).toBeTruthy()
  mockRoutes['/parties/cccc/host'] = { status: 500, body: { error: 'server', message: 'Oops' } }
  const reads = () => mockCalls.filter((c) => c.url.endsWith('/parties/cccc/host')).length
  const before = reads()
  await fireEvent(screen.getByTestId('parties-list'), 'refresh')
  await waitFor(() => expect(reads()).toBe(before + 1))
  // A hiccup says nothing new about the link, so the offer stays.
  expect(screen.getByRole('button', { name: 'Remove from this phone' })).toBeTruthy()
})
