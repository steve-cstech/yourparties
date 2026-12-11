import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { Alert, DeviceEventEmitter, Dimensions, Platform, StyleSheet } from 'react-native'

jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: () => null,
  DateTimePickerAndroid: { open: jest.fn() },
}))
jest.mock('../src/cover', () => ({ pickAndShrinkCover: jest.fn() }))
jest.mock('expo-web-browser', () => ({
  openBrowserAsync: jest.fn().mockResolvedValue({ type: 'opened' }),
  getCustomTabsSupportingBrowsersAsync: jest.fn(),
}))
jest.mock('expo-router', () => {
  const React = require('react')
  const { Text } = require('react-native')
  return {
    router: { push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), back: jest.fn() },
    useLocalSearchParams: () => ({ slug: 'abcdefghij' }),
    useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]),
    Link: ({ children, href }: { children: React.ReactNode; href: string }) => <Text accessibilityHint={href}>{children}</Text>,
  }
})

type Call = { url: string; init: RequestInit }
const mockCalls: Call[] = []
let mockOver: Record<string, unknown> = {}
let mockGate: Promise<void> | null = null
let mockOpStatus = 200
jest.mock('../src/api', () => {
  const actual = jest.requireActual('../src/api')
  const { hostViewFixture } = require('../test-utils/host-view-fixture')
  const fake = (async (url: RequestInfo | URL, init?: RequestInit) => {
    mockCalls.push({ url: String(url), init: init ?? {} })
    if (init?.method === 'POST' && mockGate) await mockGate
    // Like the server, keep the guest-list switch's posted value.
    if (String(url).endsWith('/host/guest-list') && mockOpStatus === 200) {
      const on = JSON.parse(String(init?.body)).guest_list_visible === 'true'
      mockOver = { ...mockOver, details: { ...(mockOver.details as object), guest_list_visible: on } }
    }
    const isView = String(url).endsWith('/host')
    const reply = isView ? hostViewFixture(mockOver) : mockOpStatus === 200 ? { ok: true } : { message: 'Could not save that.' }
    return new Response(JSON.stringify(reply), { status: isView ? 200 : mockOpStatus })
  }) as typeof fetch
  return { ...actual, api: actual.createApi('https://example.test', fake) }
})

import { act } from '@testing-library/react-native'
import { router as mockRouter } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { SITE_URL } from '../src/config'
import * as SecureStore from 'expo-secure-store'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import Dashboard from '../app/party/[slug]/index'
import { parseWallClock } from '../src/dates'
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { getHostLinks, saveHostLink } from '../src/secure'
import { SessionProvider } from '../src/session'

const metricsWith = (bottom: number) => ({ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom } })
const metrics = metricsWith(0)
const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
const ui = (
  <SafeAreaProvider initialMetrics={metrics}>
    <SessionProvider>
      <Dashboard />
    </SessionProvider>
  </SafeAreaProvider>
)
const ops = () => mockCalls.filter((c) => c.init.method === 'POST' && /\/host\/.+/.test(c.url))
const lastBody = () => JSON.parse(String(ops().at(-1)!.init.body))
async function openSettings(bottomInset = 0) {
  await render(
    bottomInset ? (
      <SafeAreaProvider initialMetrics={metricsWith(bottomInset)}>
        <SessionProvider>
          <Dashboard />
        </SessionProvider>
      </SafeAreaProvider>
    ) : (
      ui
    ),
  )
  await fireEvent.press(await screen.findByRole('tab', { name: 'Settings' }))
}

beforeEach(async () => {
  store.clear()
  mockCalls.length = 0
  mockOver = {}
  mockGate = null
  mockOpStatus = 200
  jest.restoreAllMocks()
  jest.mocked(mockRouter.replace).mockClear()
  jest.mocked(mockRouter.dismissTo).mockClear()
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.[buttons.length - 1]?.onPress?.())
  await saveHostLink({ slug: 'abcdefghij', hostToken: 'h'.repeat(43) })
})

test('saving details sends every field, blank ones as empty strings', async () => {
  await openSettings()
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Garden party')
  await fireEvent.press(screen.getByRole('button', { name: 'Save details' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/details$/)
  expect(lastBody()).toEqual({
    title: 'Garden party',
    host_name: '',
    starts_at: '2026-08-08T18:00',
    location_text: '',
    headcount_est: '',
    vibe: '',
  })
})

// A date the phone can't show (it falls in a clock change's missing hour in the
// phone's own zone, so parseWallClock refuses it) leaves the field empty; saving
// another setting must send it back exactly as the server sent it, not wipe it.
// Where the test runner's zone has no gap at that moment, a day that doesn't exist
// stands in: either way the phone can't read it.
const UNSHOWABLE = parseWallClock('2026-03-29T01:30') === null ? '2026-03-29T01:30' : '2026-02-29T18:00'

test('a date the phone cannot show is sent back as it was when another field is saved', async () => {
  expect(parseWallClock(UNSHOWABLE)).toBeNull()
  mockOver = { startsAtInput: UNSHOWABLE }
  await openSettings()
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Garden party')
  await fireEvent.press(screen.getByRole('button', { name: 'Save details' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(lastBody()).toMatchObject({ title: 'Garden party', starts_at: UNSHOWABLE })
})

test('clearing the date sends it empty', async () => {
  await openSettings()
  await fireEvent.press(screen.getByRole('button', { name: 'Clear when' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Save details' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(lastBody()).toMatchObject({ starts_at: '' })
})

test('the time zone row hides on an older server (no timeZoneLabel) and posts no zone', async () => {
  await openSettings()
  expect(screen.queryByLabelText(/^Time zone:/)).toBeNull()
  await fireEvent.press(screen.getByRole('button', { name: 'Save details' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(lastBody()).not.toHaveProperty('time_zone')
})

test('changing the time zone posts it with the details; leaving it alone posts none', async () => {
  mockOver = { timeZone: 'Europe/London', timeZoneLabel: 'UK time' }
  await openSettings()
  expect(screen.getByLabelText('Time zone: UK time. Change')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', { name: 'Save details' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(lastBody()).not.toHaveProperty('time_zone')

  await fireEvent.press(screen.getByLabelText('Time zone: UK time. Change'))
  await fireEvent.changeText(await screen.findByLabelText('Search'), 'new york')
  await fireEvent.press(await screen.findByRole('button', { name: 'New York' }))
  await waitFor(() => expect(screen.getByLabelText('Time zone: New York time. Change')).toBeTruthy())
  await fireEvent.press(screen.getByRole('button', { name: 'Save details' }))
  await waitFor(() => expect(ops()).toHaveLength(2))
  expect(JSON.parse(String(ops()[1].init.body))).toMatchObject({ starts_at: '2026-08-08T18:00', time_zone: 'America/New_York' })
})

test('the privacy toggles post true/false strings', async () => {
  mockOver = { details: { title: 'Summer BBQ', guest_list_visible: true }, remindNextYear: { canSet: true, on: false } }
  await openSettings()
  await fireEvent(screen.getByLabelText("Show who's coming"), 'valueChange', false)
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/guest-list$/)
  expect(lastBody()).toEqual({ guest_list_visible: 'false' })
  await fireEvent(screen.getByLabelText('Remind me next year'), 'valueChange', true)
  await waitFor(() => expect(ops()).toHaveLength(2))
  expect(ops()[1].url).toMatch(/\/host\/remind$/)
  expect(lastBody()).toEqual({ remind_next_year: 'true' })
})

test.each([
  [{ kind: 'anon' }, 'Sign in to keep this party findable'],
  [{ kind: 'owned', email: 'a@b.co' }, 'Saved to a@b.co'],
  [{ kind: 'owned-by-other' }, 'Saved to another account'],
])('the account card follows account.kind: %j', async (account, text) => {
  mockOver = { account }
  await openSettings()
  expect(screen.getByText(text)).toBeTruthy()
})

test.each([
  [{ canSet: false, saved: false }, 'Sign in and save this party to your account to get a reminder next year.'],
  [
    { canSet: false, saved: true },
    'Sign in to the account this party is saved to, then you can ask for an email 11 months after the party to host it again.',
  ],
])('the remind note for %j', async (remindNextYear, text) => {
  mockOver = { remindNextYear }
  await openSettings()
  expect(screen.getByText(text)).toBeTruthy()
})

test('the account card follows account.kind: signed-in can save the party', async () => {
  store.set('yp.session', 's'.repeat(43))
  mockOver = { account: { kind: 'signed-in', email: 'a@b.co' } }
  await openSettings()
  await fireEvent.press(screen.getByRole('button', { name: 'Save to my account' }))
  await waitFor(() => expect(mockCalls.some((c) => c.url.endsWith('/me/attach'))).toBe(true))
  const attach = mockCalls.find((c) => c.url.endsWith('/me/attach'))!
  expect(JSON.parse(String(attach.init.body))).toEqual({ slug: 'abcdefghij' })
})

// Saving the party makes the account its owner: the account's list (My parties,
// Account, account deletion) is re-read, as Create does.
test('saving the party to the account re-reads the account afterwards', async () => {
  store.set('yp.session', 's'.repeat(43))
  mockOver = { account: { kind: 'signed-in', email: 'a@b.co' } }
  await openSettings()
  const urls = () => mockCalls.map((c) => c.url.replace('https://example.test/api/app/v1', ''))
  await fireEvent.press(screen.getByRole('button', { name: 'Save to my account' }))
  await waitFor(() => expect(urls()).toContain('/me/attach'))
  await waitFor(() => expect(urls().slice(urls().indexOf('/me/attach')).includes('/me')).toBe(true))
})

test('a failed save to the account does not re-read the account', async () => {
  store.set('yp.session', 's'.repeat(43))
  mockOver = { account: { kind: 'signed-in', email: 'a@b.co' } }
  await openSettings()
  const urls = () => mockCalls.map((c) => c.url.replace('https://example.test/api/app/v1', ''))
  mockOpStatus = 500
  await fireEvent.press(screen.getByRole('button', { name: 'Save to my account' }))
  await waitFor(() => expect(urls()).toContain('/me/attach'))
  await act(async () => {})
  expect(urls().slice(urls().indexOf('/me/attach')).includes('/me')).toBe(false)
})

test('deleting the party removes the held link and goes home', async () => {
  await openSettings()
  await fireEvent.press(screen.getByRole('button', { name: 'Delete this party' }))
  await waitFor(() => expect(mockRouter.dismissTo).toHaveBeenCalledWith('/'))
  expect(mockCalls.some((c) => c.init.method === 'DELETE' && c.url.endsWith('/parties/abcdefghij'))).toBe(true)
  expect(await getHostLinks()).toEqual([])
})

test('Open on the web opens the host link in the in-app browser', async () => {
  await openSettings()
  await fireEvent.press(screen.getByRole('button', { name: 'Open on the web' }))
  expect(WebBrowser.openBrowserAsync).toHaveBeenLastCalledWith(`${SITE_URL}/p/abcdefghij/host/${'h'.repeat(43)}`)
})

test('Open on the web opens the session dashboard for a party with no held link', async () => {
  store.clear()
  store.set('yp.session', 's'.repeat(43))
  await openSettings()
  await fireEvent.press(screen.getByRole('button', { name: 'Open on the web' }))
  expect(WebBrowser.openBrowserAsync).toHaveBeenLastCalledWith(`${SITE_URL}/p/abcdefghij/host`)
})

test('Open on the web on an Android phone with no browser to keep the host link in says so and opens nothing', async () => {
  jest.replaceProperty(Platform, 'OS', 'android')
  jest.mocked(WebBrowser.getCustomTabsSupportingBrowsersAsync).mockResolvedValue({ browserPackages: [], servicePackages: [] })
  jest.mocked(WebBrowser.openBrowserAsync).mockClear()
  await openSettings()
  await fireEvent.press(screen.getByRole('button', { name: 'Open on the web' }))
  expect(await screen.findByText("Couldn't open a web browser on this phone.")).toBeTruthy()
  expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled()
})

test('a privacy switch moves at once, stays live while it saves, and posts quick taps in order', async () => {
  mockOver = { details: { title: 'Summer BBQ', guest_list_visible: true }, remindNextYear: { canSet: true, on: false } }
  await openSettings()
  let release!: () => void
  mockGate = new Promise<void>((r) => (release = r))
  const sw = () => screen.getByLabelText("Show who's coming")
  await fireEvent(sw(), 'valueChange', false)
  expect(sw().props.value).toBe(false)
  expect(sw().props.disabled).toBeFalsy()
  expect(screen.getByLabelText('Remind me next year').props.disabled).toBeFalsy()
  await fireEvent(sw(), 'valueChange', true)
  await fireEvent(sw(), 'valueChange', false)
  expect(sw().props.value).toBe(false)
  await act(async () => release())
  await waitFor(() => expect(ops()).toHaveLength(3))
  expect(ops().map((c) => JSON.parse(String(c.init.body)))).toEqual([
    { guest_list_visible: 'false' },
    { guest_list_visible: 'true' },
    { guest_list_visible: 'false' },
  ])
  expect(sw().props.value).toBe(false)
})

test('a privacy switch whose save fails goes back and says why', async () => {
  mockOver = { details: { title: 'Summer BBQ', guest_list_visible: true }, remindNextYear: { canSet: true, on: false } }
  mockOpStatus = 400
  await openSettings()
  await fireEvent(screen.getByLabelText("Show who's coming"), 'valueChange', false)
  await waitFor(() => expect(screen.getByText('Could not save that.')).toBeTruthy())
  expect(screen.getByLabelText("Show who's coming").props.value).toBe(true)
})

// ---- Your turn next ----

const CONTINUES = { title: 'Summer BBQ 2025', slug: 'lastpartyab', showOnPrevious: true }
const SHOW_PREV = "Show the last party's guests where the next one is"

test('a party not picked up from another has no show-on-previous switch', async () => {
  await openSettings()
  expect(screen.queryByLabelText(SHOW_PREV)).toBeNull()
})

test('a picked-up party\'s switch says where it came from and posts true/false strings', async () => {
  mockOver = { continues: CONTINUES }
  await openSettings()
  expect(
    screen.getByText(
      'Picked up from Summer BBQ 2025. When this is on, its page links here, so its guests can see when and where this party is.',
    ),
  ).toBeTruthy()
  expect(screen.getByLabelText(SHOW_PREV).props.value).toBe(true)
  let release!: () => void
  mockGate = new Promise<void>((r) => (release = r))
  await fireEvent(screen.getByLabelText(SHOW_PREV), 'valueChange', false)
  // Moves at once, and stays live while it saves.
  expect(screen.getByLabelText(SHOW_PREV).props.value).toBe(false)
  expect(screen.getByLabelText(SHOW_PREV).props.disabled).toBeFalsy()
  await act(async () => release())
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/show-on-previous$/)
  expect(lastBody()).toEqual({ show_on_previous: 'false' })
})

test('a refused show-on-previous switch goes back and says why', async () => {
  mockOver = { continues: { ...CONTINUES, showOnPrevious: false } }
  mockOpStatus = 400
  await openSettings()
  await fireEvent(screen.getByLabelText(SHOW_PREV), 'valueChange', true)
  await waitFor(() => expect(screen.getByText('Could not save that.')).toBeTruthy())
  expect(screen.getByLabelText(SHOW_PREV).props.value).toBe(false)
})

test('"Saved ✓" shows after a save and goes as soon as a field changes again', async () => {
  mockOver = { timeZone: 'Europe/London', timeZoneLabel: 'UK time' }
  await openSettings()
  await fireEvent.press(screen.getByRole('button', { name: 'Save details' }))
  expect(await screen.findByText('Saved ✓')).toBeTruthy()

  // A new time zone isn't saved yet, so the tick must not sit under it.
  await fireEvent.press(screen.getByLabelText('Time zone: UK time. Change'))
  await fireEvent.press(await screen.findByRole('button', { name: 'Paris' }))
  await waitFor(() => expect(screen.getByLabelText('Time zone: Paris time. Change')).toBeTruthy())
  expect(screen.queryByText('Saved ✓')).toBeNull()

  // Saving it brings the tick back, and the reload that follows keeps it.
  mockOver = { timeZone: 'Europe/Paris', timeZoneLabel: 'Paris time' }
  await fireEvent.press(screen.getByRole('button', { name: 'Save details' }))
  expect(await screen.findByText('Saved ✓')).toBeTruthy()
  await waitFor(() => expect(screen.getByLabelText('Time zone: Paris time. Change')).toBeTruthy())
  expect(screen.getByText('Saved ✓')).toBeTruthy()

  // Typing in any field hides it again.
  await fireEvent.changeText(screen.getByLabelText('Where'), 'The garden')
  expect(screen.queryByText('Saved ✓')).toBeNull()
})

// The time zone sheet holds a search field: with the keyboard up (300 tall) it
// must sit above the keyboard and fit the room left, or the field and its
// results are hidden behind it (seen on an iPhone SE, 1.0.1 build 8,
// and on a Galaxy S25, build 11).
// Android reports the keyboard without the navigation bar under it (48dp here),
// so the sheet adds it; iOS's height already reaches the bottom of the screen.
test.each([
  ['ios', 'keyboardWillShow', 'keyboardWillHide', 300],
  ['android', 'keyboardDidShow', 'keyboardDidHide', 348],
] as const)('on %s the time zone sheet stays in view above an open keyboard', async (os, show, hide, lift) => {
  const restoreOS = jest.replaceProperty(Platform, 'OS', os)
  try {
    mockOver = { timeZone: 'Europe/London', timeZoneLabel: 'UK time' }
    await openSettings(48)
    await fireEvent.press(screen.getByLabelText('Time zone: UK time. Change'))
    const style = () => StyleSheet.flatten(screen.getByTestId('time-zone-sheet').props.style)
    const emit = (name: string) =>
      act(() => {
        DeviceEventEmitter.emit(name, { endCoordinates: { screenX: 0, screenY: 500, width: 390, height: 300 }, duration: 0, easing: 'keyboard' })
      })
    expect(style().bottom).toBe(0)
    await emit(show)
    expect(style().bottom).toBe(lift)
    // Never taller than the room above the keyboard.
    expect(style().maxHeight).toBeLessThan(Dimensions.get('window').height - lift)
    await emit(hide)
    expect(style().bottom).toBe(0)
  } finally {
    restoreOS.restore()
  }
})

// ---- "Start at 05:00?" ----

test('an early date already saved is not asked about when another field is saved', async () => {
  const alert = jest.spyOn(Alert, 'alert')
  mockOver = { startsAtInput: '2026-08-08T05:00' }
  await openSettings()
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Dawn chorus')
  await fireEvent.press(screen.getByRole('button', { name: 'Save details' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(alert).not.toHaveBeenCalled()
  expect(lastBody()).toMatchObject({ title: 'Dawn chorus', starts_at: '2026-08-08T05:00' })
})

test('a newly picked 05:00 is asked about; "Change time" saves nothing, "Yes" saves it', async () => {
  jest.replaceProperty(Platform, 'OS', 'android')
  // The Android dialogs: the date, then the time, each "set".
  jest.mocked(DateTimePickerAndroid.open).mockImplementation((o) => {
    const set = { type: 'set' as const, nativeEvent: { timestamp: 0, utcOffset: 0 } }
    o.onChange!(set, o.mode === 'date' ? new Date(2026, 7, 9) : new Date(2000, 0, 1, 5, 0))
  })
  const titles: string[] = []
  let answer = 'Change time'
  jest.spyOn(Alert, 'alert').mockImplementation((t, _m, buttons) => {
    titles.push(String(t))
    buttons?.find((b) => b.text === answer)?.onPress?.()
  })
  await openSettings()
  await fireEvent.press(screen.getByRole('button', { name: 'When' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Save details' }))
  expect(titles).toEqual(['Start at 05:00?'])
  expect(ops()).toHaveLength(0)
  answer = 'Yes, 05:00'
  await fireEvent.press(screen.getByRole('button', { name: 'Save details' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(lastBody()).toMatchObject({ starts_at: '2026-08-09T05:00' })
})
