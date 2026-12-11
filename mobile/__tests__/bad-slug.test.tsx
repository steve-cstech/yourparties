import { fireEvent, render, screen } from '@testing-library/react-native'

// The dashboard and share screens take their party from the address. A link that
// opens the app with a malformed one gets a calm "not recognised" screen, not a
// crash, and no request goes out with the sign-in.
jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())
const params: { slug?: unknown } = {}
jest.mock('expo-router', () => {
  const React = require('react')
  return {
    router: { push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), back: jest.fn() },
    useLocalSearchParams: () => params,
    useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]),
  }
})

type Call = { url: string; init: RequestInit }
const mockCalls: Call[] = []
jest.mock('../src/api', () => {
  const actual = jest.requireActual('../src/api')
  const fake = (async (url: RequestInfo | URL, init?: RequestInit) => {
    mockCalls.push({ url: String(url), init: init ?? {} })
    return new Response(JSON.stringify({ email: 'a@b.co', parties: [] }), { status: 200 })
  }) as typeof fetch
  return { ...actual, api: actual.createApi('https://example.test', fake) }
})

import { router } from 'expo-router'
import * as SecureStore from 'expo-secure-store'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import Dashboard from '../app/party/[slug]/index'
import Created from '../app/party/[slug]/created'
import { setSession } from '../src/secure'
import { SessionProvider } from '../src/session'

const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
const wrap = (el: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={metrics}>
    <SessionProvider>{el}</SessionProvider>
  </SafeAreaProvider>
)

beforeEach(async () => {
  store.clear()
  mockCalls.length = 0
  jest.mocked(router.replace).mockClear()
  jest.mocked(router.dismissTo).mockClear()
  await setSession('s'.repeat(43))
})

test.each([
  ['the dashboard', '../me', <Dashboard key="d" />],
  ['the dashboard', ['abcdefghij', 'x'], <Dashboard key="d" />],
  ['the share screen', 'a/b?c', <Created key="c" />],
])('%s with the party address %p says the link is not recognised and sends nothing', async (_name, slug, el) => {
  params.slug = slug
  await render(wrap(el))
  expect(await screen.findByText("We don't recognise that link")).toBeTruthy()
  expect(mockCalls.filter((c) => c.url.includes('/parties'))).toEqual([])
  await fireEvent.press(screen.getByRole('button', { name: 'Go to My parties' }))
  expect(router.dismissTo).toHaveBeenCalledWith('/')
})
