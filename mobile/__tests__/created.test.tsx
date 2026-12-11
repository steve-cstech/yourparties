import { render, screen } from '@testing-library/react-native'

// The share screen after creating a party: the party's date line, which says "Date
// to be decided" while guests vote on it, and "See what guests see".
jest.mock('expo-web-browser', () => ({
  openBrowserAsync: jest.fn(async () => ({ type: 'opened' })),
  getCustomTabsSupportingBrowsersAsync: jest.fn(),
}))
jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())
jest.mock('expo-router', () => {
  const React = require('react')
  return {
    router: { push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), back: jest.fn() },
    useLocalSearchParams: () => ({ slug: 'abcdefghij' }),
    useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]),
  }
})
let mockOver: Record<string, unknown> = {}
jest.mock('../src/api', () => {
  const actual = jest.requireActual('../src/api')
  const { hostViewFixture } = require('../test-utils/host-view-fixture')
  const fake = (async () => new Response(JSON.stringify(hostViewFixture(mockOver)), { status: 200 })) as typeof fetch
  return { ...actual, api: actual.createApi('https://example.test', fake) }
})

import { fireEvent } from '@testing-library/react-native'
import * as SecureStore from 'expo-secure-store'
import * as WebBrowser from 'expo-web-browser'
import { SITE_URL } from '../src/config'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import Created from '../app/party/[slug]/created'
import { saveHostLink, setSession } from '../src/secure'
import { SessionProvider } from '../src/session'

const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
const ui = (
  <SafeAreaProvider initialMetrics={metrics}>
    <SessionProvider>
      <Created />
    </SessionProvider>
  </SafeAreaProvider>
)

const open = jest.mocked(WebBrowser.openBrowserAsync)

beforeEach(async () => {
  store.clear()
  open.mockClear()
  mockOver = {}
  await saveHostLink({ slug: 'abcdefghij', hostToken: 'h'.repeat(43) })
})

test('shows the party date under its title', async () => {
  await render(ui)
  expect(await screen.findByText('Summer BBQ')).toBeTruthy()
  expect(screen.getByText('Sat 8 Aug, 6pm')).toBeTruthy()
})

test('says Date to be decided while guests vote on it', async () => {
  mockOver = { whenLabel: null, whenRelative: null, dateVote: { state: 'open', options: [] } }
  await render(ui)
  expect(await screen.findByText('Date to be decided')).toBeTruthy()
})

test('an undated party with no vote (or an older server) shows no date line', async () => {
  mockOver = { whenLabel: null, whenRelative: null }
  await render(ui)
  await screen.findByText('Summer BBQ')
  expect(screen.queryByText('Date to be decided')).toBeNull()
})

test('tells the host that guests need no app or account', async () => {
  await render(ui)
  expect(await screen.findByText('Guests open it in their browser. No app to download, no account.')).toBeTruthy()
})

// Through the web's preview address, which drops the host cookie before showing the
// guest page, so the host's own look isn't counted as a guest's.
test('See what guests see opens the preview address on the web', async () => {
  await render(ui)
  await fireEvent.press(await screen.findByText('See what guests see'))
  expect(open).toHaveBeenCalledWith(`${SITE_URL}/p/abcdefghij/host/${'h'.repeat(43)}/preview`)
})

test('a preview that cannot open says so', async () => {
  open.mockRejectedValueOnce(new Error('no browser'))
  await render(ui)
  await fireEvent.press(await screen.findByText('See what guests see'))
  expect(await screen.findByText("Couldn't open a web browser on this phone.")).toBeTruthy()
})

// With only the signed-in session, the browser couldn't be marked as the host's, so
// the preview would count as a guest view: no button. The line still shows.
test('a party this phone holds no host link for has no preview button', async () => {
  store.clear()
  await setSession('s'.repeat(43))
  await render(ui)
  await screen.findByText('Summer BBQ')
  expect(screen.getByText('Guests open it in their browser. No app to download, no account.')).toBeTruthy()
  expect(screen.queryByText('See what guests see')).toBeNull()
  expect(screen.queryByText('Copy host link')).toBeNull()
})
