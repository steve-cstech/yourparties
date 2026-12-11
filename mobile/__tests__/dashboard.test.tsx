import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native'
import { ActionSheetIOS, Alert, AppState, Keyboard, Platform } from 'react-native'

jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())
jest.mock('expo-web-browser', () => ({
  openBrowserAsync: jest.fn().mockResolvedValue({ type: 'opened' }),
  getCustomTabsSupportingBrowsersAsync: jest.fn(),
}))
// The iOS inline picker, as a view carrying its props, so a test can pick a date.
jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = require('react-native')
  return {
    __esModule: true,
    default: (props: object) => <View testID="native-picker" {...props} />,
    DateTimePickerAndroid: { open: jest.fn() },
  }
})
jest.mock('expo-router', () => {
  const React = require('react')
  return {
    router: { push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), back: jest.fn() },
    useLocalSearchParams: () => ({ slug: 'abcdefghij' }),
    useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]),
  }
})

type Call = { url: string; init: RequestInit }
const mockCalls: Call[] = []
let mockOver: Record<string, unknown> = {}
// What a host op answers (it may carry a notice).
let mockOpReply: Record<string, unknown> = { ok: true }
let mockOpStatus = 200
// When set, host ops wait for it, so a test can tap again while one is in flight.
let mockGate: Promise<void> | null = null
// When set, only host ops whose URL matches wait (e.g. a removal held open while
// a test checks that the next op waits for it).
let mockHold: { url: RegExp; until: Promise<void> } | null = null
// Holds host ops matching `url` until the returned function is called.
function hold(url: RegExp) {
  let release!: () => void
  mockHold = { url, until: new Promise((r) => (release = r)) }
  return async () => {
    await act(async () => release())
  }
}
// Lets every pending promise and timer callback run (no fake timers here).
const settle = () => act(async () => new Promise((r) => setTimeout(r, 50)))
jest.mock('../src/api', () => {
  const actual = jest.requireActual('../src/api')
  const { hostViewFixture } = require('../test-utils/host-view-fixture')
  const fake = (async (url: RequestInfo | URL, init?: RequestInit) => {
    mockCalls.push({ url: String(url), init: init ?? {} })
    if (init?.method === 'POST' && mockGate) await mockGate
    if (init?.method === 'POST' && mockHold && mockHold.url.test(String(url))) await mockHold.until
    const isView = String(url).endsWith('/host')
    return new Response(JSON.stringify(isView ? hostViewFixture(mockOver) : mockOpReply), {
      status: isView ? 200 : mockOpStatus,
    })
  }) as typeof fetch
  return { ...actual, api: actual.createApi('https://example.test', fake) }
})

import * as SecureStore from 'expo-secure-store'
import * as WebBrowser from 'expo-web-browser'
import { Linking, Share } from 'react-native'
import { SITE_URL } from '../src/config'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import Dashboard from '../app/party/[slug]/index'
import { hostViewFixture } from '../test-utils/host-view-fixture'
import { saveHostLink, setSession } from '../src/secure'
import { SessionProvider } from '../src/session'

const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
const ui = (
  <SafeAreaProvider initialMetrics={metrics}>
    <SessionProvider>
      <Dashboard />
    </SessionProvider>
  </SafeAreaProvider>
)
// iOS menus are the system action sheet (OptionsSheet): each one shown is recorded
// here, and a test picks from it by label.
const actionSheets: { options: string[]; destructive: number[]; pick: (i: number) => void }[] = []
// Every Alert's button count: Android shows only the first three, so a menu longer
// than that must be an options sheet, not an Alert.
const alertSizes: number[] = []
// Every Alert's title: Android cuts a long title off, so the title is a short
// question and the consequences go in the message.
const alertTitles: string[] = []
afterEach(() => {
  const largest = Math.max(0, ...alertSizes)
  const titles = alertTitles.splice(0)
  alertSizes.length = 0
  expect(largest).toBeLessThanOrEqual(3)
  for (const t of titles) expect(t.length).toBeLessThanOrEqual(40)
})
// Which Alert button gets pressed: the last (confirming) one, or one by its text.
function pressing(which: 'last' | string) {
  jest.spyOn(Alert, 'alert').mockImplementation((t, _m, buttons) => {
    alertTitles.push(String(t))
    alertSizes.push(buttons?.length ?? 0)
    const b = which === 'last' ? buttons?.[buttons.length - 1] : buttons?.find((x) => x.text === which)
    b?.onPress?.()
  })
}
const ops = () => mockCalls.filter((c) => c.init.method === 'POST' && /\/host\/.+/.test(c.url))
const lastBody = () => JSON.parse(String(ops().at(-1)!.init.body))

beforeEach(async () => {
  store.clear()
  mockCalls.length = 0
  mockOver = {}
  mockOpReply = { ok: true }
  mockOpStatus = 200
  mockGate = null
  mockHold = null
  jest.restoreAllMocks()
  pressing('last')
  actionSheets.length = 0
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((o, pick) => {
    actionSheets.push({ options: o.options, destructive: [o.destructiveButtonIndex ?? []].flat(), pick })
  })
  await saveHostLink({ slug: 'abcdefghij', hostToken: 'h'.repeat(43) })
})

test('shows the four tabs and opens on Overview with the counts', async () => {
  await render(ui)
  await screen.findByText('Summer BBQ')
  for (const t of ['Overview', 'Guests', 'Bring-list', 'Settings']) {
    expect(screen.getByRole('tab', { name: t })).toBeTruthy()
  }
  expect(screen.getByRole('tab', { name: 'Overview' }).props.accessibilityState.selected).toBe(true)
  expect(screen.getByLabelText('Going: 2')).toBeTruthy()
  expect(screen.getByLabelText('Maybe: 1')).toBeTruthy()
  expect(screen.getByLabelText('Items open: 1')).toBeTruthy()
  expect(screen.getByLabelText('Songs: 1')).toBeTruthy()
})

test('two guests with the same name are two rows', async () => {
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  const rows = screen.getAllByTestId('guest-row')
  expect(rows).toHaveLength(3)
  expect(rows.filter((r) => within(r).queryByText('Sam'))).toHaveLength(2)
})

test('adding an item posts name, qty and the picked icon as strings', async () => {
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Bring-list' }))
  await fireEvent.changeText(screen.getByLabelText('New item'), 'Ice')
  await fireEvent.changeText(screen.getByLabelText('Quantity needed'), '2')
  await fireEvent.press(screen.getByRole('button', { name: 'Choose an icon for the new item' }))
  await fireEvent.press(await screen.findByRole('button', { name: 'Ice' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Add' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/items$/)
  expect(lastBody()).toEqual({ name: 'Ice', qty_needed: '2', icon: 'ice' })
})

test('posting an update sends email_guests only when the toggle is on', async () => {
  await render(ui)
  await fireEvent.changeText(await screen.findByLabelText('Post an update'), 'Hello')
  await fireEvent.press(screen.getByRole('button', { name: 'Post update' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(lastBody()).toEqual({ body: 'Hello', email_guests: 'on' })
  await fireEvent(screen.getByLabelText('Email guests'), 'valueChange', false)
  await fireEvent.changeText(screen.getByLabelText('Post an update'), 'Again')
  await fireEvent.press(screen.getByRole('button', { name: 'Post update' }))
  await waitFor(() => expect(ops()).toHaveLength(2))
  expect(lastBody()).toEqual({ body: 'Again' })
})

// Like the web, where the tabs are only hidden: turning "Email guests" off holds
// while the host moves between tabs, until the dashboard is opened again.
test('"Email guests" stays off across tab switches', async () => {
  await render(ui)
  await fireEvent(await screen.findByLabelText('Email guests'), 'valueChange', false)
  await fireEvent.press(screen.getByRole('tab', { name: 'Guests' }))
  await fireEvent.press(screen.getByRole('tab', { name: 'Overview' }))
  expect(screen.getByLabelText('Email guests').props.value).toBe(false)
  await fireEvent.changeText(screen.getByLabelText('Post an update'), 'Quiet note')
  await fireEvent.press(screen.getByRole('button', { name: 'Post update' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(lastBody()).toEqual({ body: 'Quiet note' })
})

test('a posted update puts the keyboard away, so its confirmation shows; a failed one keeps it up', async () => {
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {})
  await render(ui)
  mockOpReply = { ok: false, error: 'Nope' }
  mockOpStatus = 400
  await fireEvent.changeText(await screen.findByLabelText('Post an update'), 'Hello')
  await fireEvent.press(screen.getByRole('button', { name: 'Post update' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  await screen.findByTestId('toast-error')
  expect(dismiss).not.toHaveBeenCalled()
  mockOpReply = { ok: true }
  mockOpStatus = 200
  await fireEvent.press(screen.getByRole('button', { name: 'Post update' }))
  await screen.findByText('Update posted ✓')
  expect(dismiss).toHaveBeenCalledTimes(1)
})

test("a posted update shows the server's email count, not a plain tick", async () => {
  await render(ui)
  mockOpReply = { ok: true, notice: 'Update posted ✓ Emailed 12 of 14 guests.' }
  const box = await screen.findByLabelText('Post an update')
  const viewsBefore = viewLoads()
  await fireEvent.changeText(box, 'Hello')
  await fireEvent.press(screen.getByRole('button', { name: 'Post update' }))
  expect(await screen.findByText('Update posted ✓ Emailed 12 of 14 guests.')).toBeTruthy()
  await waitFor(() => expect(ops()).toHaveLength(1))
  // Wait for the reload after the op (a second read of the party), then let it settle:
  // the plain message must not cover the notice.
  await waitFor(() => expect(viewLoads()).toBeGreaterThan(viewsBefore))
  await settle()
  expect(screen.queryByText('Update posted ✓')).toBeNull()
  expect(screen.getByText('Update posted ✓ Emailed 12 of 14 guests.')).toBeTruthy()
})

test("removing a guest's RSVP hides it at once and posts its id once the Undo is dismissed", async () => {
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Options for Alex' }))
  await choose('Remove RSVP')
  expect(within(await screen.findByTestId('toast-status')).getByText('RSVP removed')).toBeTruthy()
  expect(ops()).toHaveLength(0)
  // Alex had only an RSVP: the whole row goes while the Undo waits.
  expect(screen.queryByRole('button', { name: 'Options for Alex' })).toBeNull()
  await fireEvent.press(within(screen.getByTestId('toast-status')).getByRole('button', { name: 'Dismiss' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/rsvps\/delete$/)
  expect(lastBody()).toEqual({ rsvp_id: 'rsvp-3' })
})

test('Undo brings the RSVP back and posts nothing', async () => {
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Options for Alex' }))
  await choose('Remove RSVP')
  await fireEvent.press(within(await screen.findByTestId('toast-status')).getByRole('button', { name: 'Undo' }))
  expect(screen.getByRole('button', { name: 'Options for Alex' })).toBeTruthy()
  await waitFor(() => expect(screen.queryByTestId('toast-status')).toBeNull())
  expect(ops()).toHaveLength(0)
})

test('a pending removal is sent when the app goes to the background', async () => {
  const listeners: ((s: string) => void)[] = []
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, fn) => {
    listeners.push(fn as (s: string) => void)
    return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>
  })
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Bring-list' }))
  await fireEvent.press(screen.getAllByRole('button', { name: /^Remove / })[0])
  expect(ops()).toHaveLength(0)
  await act(async () => listeners.forEach((fn) => fn('background')))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/items\/remove$/)
})

// Coming back from the background (a guest RSVPed while the host was in Safari)
// reloads the dashboard, at most once per FOREGROUND_REFRESH_MS.
function appStateListeners() {
  const listeners: ((s: string) => void)[] = []
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, fn) => {
    const f = fn as (s: string) => void
    listeners.push(f)
    return { remove: () => void listeners.splice(listeners.indexOf(f), 1) } as ReturnType<typeof AppState.addEventListener>
  })
  return (...states: string[]) => act(async () => states.forEach((s) => [...listeners].forEach((fn) => fn(s))))
}
const viewLoads = () => mockCalls.filter((c) => c.init.method !== 'POST' && c.url.endsWith('/host')).length

test('returning to the app reloads the dashboard, throttled', async () => {
  const send = appStateListeners()
  // The real clock (so waitFor can still time out), moved on by hand.
  const real = Date.now
  let now = 0
  jest.spyOn(Date, 'now').mockImplementation(() => real() + now)
  await render(ui)
  await screen.findByText('Summer BBQ')
  const first = viewLoads()
  // Straight back: the screen has only just loaded.
  now += 3_000
  await send('background', 'active')
  expect(viewLoads()).toBe(first)
  // Away for a while: reload.
  now += 20_000
  await send('background', 'active')
  await waitFor(() => expect(viewLoads()).toBe(first + 1))
  // A quick switch again: skipped.
  now += 4_000
  await send('background', 'active')
  expect(viewLoads()).toBe(first + 1)
  // A notification-centre pull (inactive, never background) is not leaving.
  now += 60_000
  await send('inactive', 'active')
  expect(viewLoads()).toBe(first + 1)
})

test('a removal pending when the app left stays hidden after the foreground reload', async () => {
  const send = appStateListeners()
  // The real clock (so waitFor can still time out), moved on by hand.
  const real = Date.now
  let now = 0
  jest.spyOn(Date, 'now').mockImplementation(() => real() + now)
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Remove Burgers' }))
  const first = viewLoads()
  now += 20_000
  await send('background')
  await waitFor(() => expect(ops()).toHaveLength(1))
  await send('active')
  await waitFor(() => expect(viewLoads()).toBeGreaterThan(first))
  // The (fake) server still lists the claim; it must not come back on screen.
  expect(screen.queryByRole('button', { name: 'Remove Burgers' })).toBeNull()
})

test('a pending removal is sent when the dashboard closes', async () => {
  const view = await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Remove Burgers' }))
  expect(ops()).toHaveLength(0)
  await act(async () => view.unmount())
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/claims\/delete$/)
  expect(lastBody()).toEqual({ claim_id: 'claim-1' })
})

test('a removal that fails comes back, with the error in the bar', async () => {
  mockOpReply = { message: 'That claim has gone.' }
  mockOpStatus = 400
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Remove Burgers' }))
  expect(screen.queryByRole('button', { name: 'Remove Burgers' })).toBeNull()
  await fireEvent.press(within(await screen.findByTestId('toast-status')).getByRole('button', { name: 'Dismiss' }))
  expect(within(await screen.findByTestId('toast-error')).getByText('That claim has gone.')).toBeTruthy()
  expect(await screen.findByRole('button', { name: 'Remove Burgers' })).toBeTruthy()
})

const photo = { id: 'photo-1', image_url: 'https://example.test/p.jpg', added_by_name: 'Sam', mine: false }

test('photo delete: Cancel posts nothing; Remove photo, once confirmed, posts the photo id', async () => {
  mockOver = { photos: [photo] }
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  const btn = screen.getByRole('button', { name: /Photo by Sam/ })
  await fireEvent(btn, 'longPress')
  await choose('Cancel')
  expect(ops()).toHaveLength(0)
  pressing('Remove')
  await fireEvent(btn, 'longPress')
  await choose('Remove photo')
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/photos\/delete$/)
  expect(lastBody()).toEqual({ photo_id: 'photo-1' })
})

test('reassigning a claim posts the claim id and the new name', async () => {
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Reassign Burgers…' }))
  await fireEvent.changeText(screen.getByLabelText('Reassign to'), 'Pat')
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/claims\/reassign$/)
  expect(lastBody()).toEqual({ claim_id: 'claim-1', guest_name: 'Pat' })
})

// Holds every host op until the returned release() is called.
function holdOps() {
  let release!: () => void
  mockGate = new Promise<void>((r) => (release = r))
  return async () => {
    await act(async () => release())
  }
}

test('a second tap on Post update while one is in flight posts nothing', async () => {
  await render(ui)
  await fireEvent.changeText(await screen.findByLabelText('Post an update'), 'Hello')
  const release = holdOps()
  // fireEvent resolves with the handler's promise, which waits on the held op.
  const first = fireEvent.press(screen.getByRole('button', { name: 'Post update' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Post update' }).props.accessibilityState).toMatchObject({
      disabled: true,
      busy: true,
    }),
  )
  const btn = screen.getByRole('button', { name: 'Post update' })
  // Only the composer is busy: the rest of the panel stays live.
  expect(screen.getByRole('button', { name: 'Delete update: Bring a jumper' }).props.accessibilityState.disabled).toBe(
    false,
  )
  await fireEvent.press(btn)
  await release()
  await first
  await waitFor(() => expect(screen.getByLabelText('Post an update').props.value).toBe(''))
  expect(ops()).toHaveLength(1)
})

test('a second tap on Add while one is in flight adds nothing', async () => {
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Bring-list' }))
  await fireEvent.changeText(screen.getByLabelText('New item'), 'Ice')
  const release = holdOps()
  const first = fireEvent.press(screen.getByRole('button', { name: 'Add' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add' }).props.accessibilityState.busy).toBe(true))
  // Only the add row is busy: the items below stay live.
  expect(screen.getAllByRole('button', { name: /^Remove / })[0].props.accessibilityState.disabled).toBe(false)
  await fireEvent.press(screen.getByRole('button', { name: 'Add' }))
  await release()
  await first
  await waitFor(() => expect(screen.getByLabelText('New item').props.value).toBe(''))
  expect(ops()).toHaveLength(1)
})

test('the bring-list shows how many are claimed, as the web does', async () => {
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Bring-list' }))
  const item = hostViewFixture().items[0]
  expect(screen.getByText(`${item.qty_needed - item.remaining} of ${item.qty_needed} claimed`)).toBeTruthy()
})

// The open action sheet: its options, in order, and choosing one.
const sheetButtons = () => actionSheets.at(-1)!.options
// The next sheet is awaited, not assumed (an option may open another).
const choose = async (name: string) => {
  await waitFor(() => expect(actionSheets.length).toBeGreaterThan(0))
  const sheet = actionSheets.shift()!
  expect(sheet.options).toContain(name)
  await act(async () => sheet.pick(sheet.options.indexOf(name)))
}
const CONFIRM_ALEX = {
  title: 'Remove Alex?',
  message: "Their RSVP, what they're bringing, their songs and photos will be deleted, and they won't be able to add anything else to this party.",
}

test("a guest's menu offers Remove RSVP, Remove from party and Report", async () => {
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Options for Alex' }))
  expect(sheetButtons()).toEqual(['Remove RSVP', 'Remove from party…', 'Report…', 'Cancel'])
  expect(actionSheets.at(-1)!.destructive).toEqual([0, 1])
  await choose('Cancel')
  expect(ops()).toHaveLength(0)
})

test('Remove from party asks first, posts the RSVP id, and shows the notice', async () => {
  mockOpReply = { ok: true, notice: 'Removed. One thing to know.' }
  const alerts: { title: string; message?: string }[] = []
  jest.spyOn(Alert, 'alert').mockImplementation((t, m, buttons) => {
    alerts.push({ title: String(t), message: m ?? undefined })
    alertTitles.push(String(t))
    alertSizes.push(buttons?.length ?? 0)
    buttons?.find((b) => b.text === 'Remove')?.onPress?.()
  })
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Options for Alex' }))
  await choose('Remove from party…')
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(alerts[0]).toEqual(CONFIRM_ALEX)
  expect(ops()[0].url).toMatch(/\/host\/guests\/remove$/)
  expect(lastBody()).toEqual({ rsvp_id: 'rsvp-3' })
  expect(await screen.findByText('Removed. One thing to know.')).toBeTruthy()
})

test("a song-only guest can be removed by their song; a host-added song has no menu", async () => {
  mockOver = {
    rsvps: [],
    items: [],
    songs: [
      { id: 'song-k', title: 'Hey Ya', artist: null, added_by_name: 'Kim', mine: false, guestKey: 'key-kim' },
      { id: 'song-h', title: 'Host pick', artist: null, added_by_name: 'Host', mine: false, guestKey: null },
    ],
  }
  pressing('Remove')
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  expect(screen.queryByRole('button', { name: 'Options for Host' })).toBeNull()
  await fireEvent.press(screen.getByRole('button', { name: 'Options for Kim' }))
  await choose('Remove from party…')
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(lastBody()).toEqual({ song_id: 'song-k' })
})

test('Report sends the reason with the guest named, then thanks the host', async () => {
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Options for Alex' }))
  await choose('Report…')
  await waitFor(() => expect(sheetButtons()).toEqual(['Spam or a scam', 'Bullying or harassment', 'Something unsafe or illegal', 'Something else', 'Cancel']))
  await choose('Bullying or harassment')
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/report$/)
  expect(lastBody()).toEqual({ reason: 'harassment', detail: 'Guest: Alex' })
  expect(await screen.findByText("Thanks. We'll take a look.")).toBeTruthy()
})

test("a photo's options: remove the uploader only when a guest added it, and report it", async () => {
  mockOver = { photos: [{ ...photo, byGuest: true }, { ...photo, id: 'photo-h', added_by_name: 'Host', byGuest: false }] }
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  await fireEvent(screen.getByRole('button', { name: /Photo by Host/ }), 'longPress')
  expect(sheetButtons()).toEqual(['Remove photo', 'Report photo…', 'Cancel'])
  await choose('Cancel')
  await fireEvent(screen.getByRole('button', { name: /Photo by Sam/ }), 'longPress')
  expect(sheetButtons()).toEqual(['Remove photo', 'Remove uploader…', 'Report photo…', 'Cancel'])
  await choose('Report photo…')
  await choose('Something unsafe or illegal')
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(lastBody()).toEqual({ reason: 'safety', photo_id: 'photo-1' })
})

test('Remove uploader removes the guest by their photo', async () => {
  mockOver = { photos: [{ ...photo, byGuest: true }] }
  pressing('Remove')
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  await fireEvent(screen.getByRole('button', { name: /Photo by Sam/ }), 'longPress')
  await choose('Remove uploader…')
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/guests\/remove$/)
  expect(lastBody()).toEqual({ photo_id: 'photo-1' })
})

test('signed out, Overview asks the host to sign in for notifications', async () => {
  await render(ui)
  expect(await screen.findByText('Get told when guests reply. Sign in to turn on notifications.')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }))
  const { router } = require('expo-router')
  expect(router.push).toHaveBeenCalledWith('/signin')
})

test('signed in on a party not saved to the account, Overview offers to save it', async () => {
  await setSession('s'.repeat(43))
  mockOver = { account: { kind: 'signed-in', email: 'a@b.co' } }
  await render(ui)
  expect(await screen.findByText('Save this party to your account to get told when guests reply.')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', { name: 'Open Settings' }))
  expect(screen.getByRole('tab', { name: 'Settings' }).props.accessibilityState.selected).toBe(true)
})

test('signed in on an owned party, there is no prompt', async () => {
  await setSession('s'.repeat(43))
  await render(ui)
  await screen.findByText('Summer BBQ')
  await waitFor(() => expect(screen.queryByText(/Sign in to turn on notifications/)).toBeNull())
  expect(screen.queryByText(/Save this party to your account/)).toBeNull()
})

test('on Android the menu is our own sheet, with Cancel', async () => {
  jest.replaceProperty(Platform, 'OS', 'android')
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Options for Alex' }))
  const sheet = await screen.findByTestId('options-sheet')
  expect(within(sheet).getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual([
    'Remove RSVP',
    'Remove from party…',
    'Report…',
    'Cancel',
  ])
  expect(actionSheets).toHaveLength(0)
  await fireEvent.press(within(sheet).getByRole('button', { name: 'Cancel' }))
  expect(ops()).toHaveLength(0)
})

test('the tabs are a segmented control; switching one is a selection', async () => {
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Settings' }))
  expect(screen.getByRole('tab', { name: 'Settings' }).props.accessibilityState.selected).toBe(true)
  expect(screen.getByRole('tab', { name: 'Overview' }).props.accessibilityState.selected).toBe(false)
})

// ---- Have we got enough? ----

const ENOUGH = {
  headcount: 24,
  sizedFor: 24,
  headcountLabel: '24 coming',
  changes: [
    { itemId: 'item-1', name: 'Burgers', from: 4, to: 24, label: 'Burgers 4 → 24' },
    { itemId: 'item-2', name: 'Ice', from: 1, to: 3, label: 'Ice 1 → 3' },
  ],
  summary: '24 coming. Burgers 4 → 24, Ice 1 → 3',
}

test('an old server (no enough) shows no enough card', async () => {
  await render(ui)
  await screen.findByText('Summer BBQ')
  expect(screen.queryByText('Have we got enough?')).toBeNull()
  await fireEvent.press(screen.getByRole('tab', { name: 'Guests' }))
  expect(screen.queryByText('Food needs')).toBeNull()
})

test.each([
  ['null cards', { enough: null, foodNeeds: null }],
  ['an enough card with nothing to change', { enough: { ...ENOUGH, changes: [] }, foodNeeds: null }],
])('no card for %s', async (_name, over) => {
  mockOver = over
  await render(ui)
  await screen.findByText('Summer BBQ')
  expect(screen.queryByText('Have we got enough?')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Update list' })).toBeNull()
  await fireEvent.press(screen.getByRole('tab', { name: 'Guests' }))
  expect(screen.queryByText('Food needs')).toBeNull()
})

test("the enough card shows the server's proposal; Update list sends pending removals first", async () => {
  mockOver = { enough: ENOUGH }
  await render(ui)
  expect(await screen.findByText('Have we got enough?')).toBeTruthy()
  expect(screen.getByText('24 coming. Burgers 4 → 24, Ice 1 → 3')).toBeTruthy()
  // An update waiting on its Undo goes before the list is worked out again.
  await fireEvent.press(screen.getByRole('button', { name: 'Delete update: Bring a jumper' }))
  expect(ops()).toHaveLength(0)
  const release = hold(/\/host\/announcements\/delete$/)
  await fireEvent.press(screen.getByRole('button', { name: 'Update list' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/announcements\/delete$/)
  // The list isn't worked out again until the delete has landed.
  await settle()
  expect(ops()).toHaveLength(1)
  await release()
  await waitFor(() => expect(ops()).toHaveLength(2))
  expect(ops()[1].url).toMatch(/\/host\/items\/enough$/)
  expect(lastBody()).toEqual({})
  expect(await screen.findByText('List updated ✓')).toBeTruthy()
})

test('Keep as is sends the proposed items, comma-joined, leaving out one waiting on its Undo', async () => {
  mockOver = { enough: ENOUGH }
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Keep as is' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/items\/keep$/)
  expect(lastBody()).toEqual({ item_ids: 'item-1,item-2' })
  expect(await screen.findByText('Kept as it is ✓')).toBeTruthy()

  // Ice removed (its Undo still showing): it leaves the card, and is sent first.
  await fireEvent.press(screen.getByRole('tab', { name: 'Bring-list' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Remove Ice' }))
  await fireEvent.press(screen.getByRole('tab', { name: 'Overview' }))
  expect(screen.getByText('24 coming. Burgers 4 → 24')).toBeTruthy()
  const release = hold(/\/host\/items\/remove$/)
  await fireEvent.press(screen.getByRole('button', { name: 'Keep as is' }))
  await waitFor(() => expect(ops()).toHaveLength(2))
  expect(ops()[1].url).toMatch(/\/host\/items\/remove$/)
  await settle()
  expect(ops()).toHaveLength(2)
  await release()
  await waitFor(() => expect(ops()).toHaveLength(3))
  expect(ops()[2].url).toMatch(/\/host\/items\/keep$/)
  expect(lastBody()).toEqual({ item_ids: 'item-1' })
})

test('a second tap on the enough card while it is in flight sends nothing more', async () => {
  mockOver = { enough: ENOUGH }
  let open!: () => void
  mockGate = new Promise((r) => (open = r))
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Update list' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Keep as is' }))
  await act(async () => open())
  await screen.findByText('List updated ✓')
  expect(ops()).toHaveLength(1)
  expect(ops()[0].url).toMatch(/\/host\/items\/enough$/)
})

test("changing an item's amount posts it with its rule; a blank rule clears it", async () => {
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Bring-list' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Change how many Burgers are needed (4)' }))
  const amount = screen.getByLabelText('How many Burgers are needed')
  expect(amount.props.value).toBe('4')
  await fireEvent.changeText(amount, '10')
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/items\/qty$/)
  expect(lastBody()).toEqual({ item_id: 'item-1', qty_needed: '10', per_guests: 'none' })
  expect(await screen.findByText('Amount saved ✓')).toBeTruthy()
  // Saved: the editor closes.
  expect(screen.queryByLabelText('How many Burgers are needed')).toBeNull()

  await fireEvent.press(screen.getByRole('button', { name: 'Change how many Ice are needed (1)' }))
  await fireEvent.changeText(screen.getByLabelText('Ice: one for every how many guests (optional)'), '8')
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(ops()).toHaveLength(2))
  expect(lastBody()).toEqual({ item_id: 'item-2', qty_needed: '1', per_guests: '8' })
})

test('a refused amount keeps the editor open with what was typed, and shows why', async () => {
  mockOpStatus = 400
  mockOpReply = { error: 'bad_request', message: 'Too many for one item.' }
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Bring-list' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Change how many Burgers are needed (4)' }))
  await fireEvent.changeText(screen.getByLabelText('How many Burgers are needed'), '9999')
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Too many for one item.')).toBeTruthy()
  expect(screen.queryByText('Amount saved ✓')).toBeNull()
  expect(screen.getByLabelText('How many Burgers are needed').props.value).toBe('9999')
})

test("a saved amount's notice reaches the bar", async () => {
  mockOpReply = { ok: true, notice: 'Raised to 6: guests have already claimed that many.' }
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Bring-list' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Change how many Burgers are needed (4)' }))
  await fireEvent.changeText(screen.getByLabelText('How many Burgers are needed'), '1')
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Raised to 6: guests have already claimed that many.')).toBeTruthy()
})

test.each([
  ['Update list', /\/host\/items\/enough$/, 'List updated ✓'],
  ['Keep as is', /\/host\/items\/keep$/, 'Kept as it is ✓'],
])('a refused %s shows the server\'s reason, not a tick', async (button, url, ok) => {
  mockOver = { enough: ENOUGH }
  mockOpStatus = 400
  mockOpReply = { error: 'bad_request', message: 'The list changed. Have another look.' }
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: button }))
  expect(await screen.findByText('The list changed. Have another look.')).toBeTruthy()
  expect(ops()[0].url).toMatch(url)
  expect(screen.queryByText(ok)).toBeNull()
})

test('a refused Add to list shows the server\'s reason, not a tick', async () => {
  mockOver = { foodNeeds: FOOD_NEEDS }
  mockOpStatus = 400
  mockOpReply = { error: 'bad_request', message: 'No guest coming has asked for that.' }
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Add Vegetarian option ×3' }))
  expect(await screen.findByText('No guest coming has asked for that.')).toBeTruthy()
  expect(screen.queryByText('Added to the bring-list ✓')).toBeNull()
})

test("an item's rule is named on its Change button, and Cancel posts nothing", async () => {
  mockOver = { items: hostViewFixture().items.map((it, i) => (i === 0 ? { ...it, perGuests: 2 } : it)) }
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Bring-list' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Change how many Burgers are needed (4, 1 for every 2 guests)' }))
  expect(screen.getByText('Was 1 for every 2 guests. Leave blank to keep the amount as typed.')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByLabelText('How many Burgers are needed')).toBeNull()
  expect(ops()).toHaveLength(0)
})

test('adding an item can carry a "1 for every N guests" rule', async () => {
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Bring-list' }))
  await fireEvent.changeText(screen.getByLabelText('New item'), 'Burgers')
  await fireEvent.changeText(screen.getByLabelText('Quantity needed'), '10')
  await fireEvent.changeText(screen.getByLabelText('One for every how many guests (optional)'), '2')
  await fireEvent.press(screen.getByRole('button', { name: 'Add' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(lastBody()).toEqual({ name: 'Burgers', qty_needed: '10', per_guests: '2' })
})

const FOOD_NEEDS = {
  needs: [
    { key: 'vegetarian', label: 'Vegetarian', count: 3, names: ['Sam', 'Alex', 'Jo'], itemName: 'Vegetarian option', itemQty: 3, covered: false, summary: 'Vegetarian ×3' },
    { key: 'kosher', label: 'Kosher', count: 2, names: ['Sam', 'Jo'], itemName: 'Kosher option', itemQty: 1, covered: false, summary: 'Kosher ×2' },
    { key: 'gluten_free', label: 'Gluten-free', count: 1, names: ['Alex'], itemName: 'Gluten-free option', itemQty: 1, covered: true, summary: 'Gluten-free ×1' },
  ],
  summary: 'Vegetarian ×3, Kosher ×2, Gluten-free ×1',
}

test('the food needs card lists who ticked what, and Add to list sends the need', async () => {
  mockOver = { foodNeeds: FOOD_NEEDS }
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  expect(screen.getByText('Food needs')).toBeTruthy()
  expect(screen.getByText(/^Vegetarian ×3, Kosher ×2, Gluten-free ×1\. Only you see these\./)).toBeTruthy()
  expect(screen.getByText(/goes on the bring list every guest sees/)).toBeTruthy()
  expect(screen.getByText('Sam, Alex, Jo')).toBeTruthy()
  // Sized by the server: one for a belief or health need, however many ticked it.
  expect(screen.getByRole('button', { name: 'Add Kosher option ×1' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Gluten-free option/ })).toBeNull()
  expect(screen.getByText('On the list ✓')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', { name: 'Add Vegetarian option ×3' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/items\/food$/)
  expect(lastBody()).toEqual({ need: 'vegetarian' })
  expect(await screen.findByText('Added to the bring-list ✓')).toBeTruthy()
})

test('Add to list waits for a removal waiting on its Undo', async () => {
  // The Gluten-free option is on the list; the host removes it (Undo showing), and
  // the card offers it again.
  const gf = { id: 'item-gf', name: 'Gluten-free option', qty_needed: 1, remaining: 1, icon: null, claims: [], covers: 'gluten_free' as const }
  mockOver = { foodNeeds: FOOD_NEEDS, items: [...hostViewFixture().items, gf] }
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Bring-list' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Remove Gluten-free option' }))
  await fireEvent.press(screen.getByRole('tab', { name: 'Guests' }))
  expect(ops()).toHaveLength(0)
  const release = hold(/\/host\/items\/remove$/)
  await fireEvent.press(screen.getByRole('button', { name: 'Add Gluten-free option ×1' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/items\/remove$/)
  await settle()
  expect(ops()).toHaveLength(1)
  await release()
  await waitFor(() => expect(ops()).toHaveLength(2))
  expect(ops()[1].url).toMatch(/\/host\/items\/food$/)
  expect(lastBody()).toEqual({ need: 'gluten_free' })
})

test("a reply waiting on its Undo takes away the cards the server counted it in", async () => {
  mockOver = { foodNeeds: FOOD_NEEDS, enough: ENOUGH }
  await render(ui)
  await fireEvent.press(await screen.findByRole('tab', { name: 'Guests' }))
  expect(screen.getByText('Food needs')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', { name: 'Options for Alex' }))
  await choose('Remove RSVP')
  // Its ticks and names would still be in the server's counts.
  expect(screen.queryByText('Food needs')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Add Vegetarian option ×3' })).toBeNull()
  await fireEvent.press(screen.getByRole('tab', { name: 'Overview' }))
  expect(screen.queryByText('Have we got enough?')).toBeNull()
})

// ---- Your turn next ----

const PASS_OFF = { on: false, sinceLabel: null, canSet: true }
const PASS_ON = { on: true, sinceLabel: 'Passed on today', canSet: true }
const NEXT = { title: 'Winter BBQ', hostName: 'Jo', slug: 'nextpartyab', startsAt: null }
const MESSAGE = 'Sam is passing it on — who’s hosting next? https://example.test/p/abcdefghij'
const SAM = { details: { title: 'Summer BBQ', host_name: 'Sam' }, isOver: true }
const shares = () => mockCalls.filter((c) => c.init.method === 'POST' && /\/share$/.test(c.url))

test('an old server (no passOn, no nextParty) shows no Pass it on card', async () => {
  mockOver = { isOver: true }
  await render(ui)
  await screen.findByText('Summer BBQ')
  expect(screen.queryByText('Pass it on')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Pass it on' })).toBeNull()
})

test('a party not over yet has no Pass it on card', async () => {
  mockOver = { passOn: { on: false, sinceLabel: null, canSet: false }, nextParty: null }
  await render(ui)
  await screen.findByText('Summer BBQ')
  expect(screen.queryByText('Pass it on')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Pass it on' })).toBeNull()
})

test('Pass it on switches on at once, posts true, then offers the message to share', async () => {
  mockOver = { ...SAM, passOn: PASS_OFF }
  await render(ui)
  let release!: () => void
  mockGate = new Promise<void>((r) => (release = r))
  await fireEvent.press(await screen.findByRole('button', { name: 'Pass it on' }))
  // Shown before the server has it, and a second tap while it saves sends nothing.
  expect(screen.getByRole('button', { name: 'WhatsApp' })).toBeTruthy()
  expect(screen.getByText(MESSAGE)).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', { name: 'Stop passing it on' }))
  mockOver = { ...SAM, passOn: PASS_ON }
  await act(async () => release())
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/pass-on$/)
  expect(lastBody()).toEqual({ pass_on: 'true' })
  expect(await screen.findByText('Passed on ✓ Now share the message with the group.')).toBeTruthy()
  await settle()
  expect(ops()).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'WhatsApp' })).toBeTruthy()
})

test('a second Pass it on tap in the same frame keeps the card passed on while the first saves', async () => {
  mockOver = { ...SAM, passOn: PASS_OFF }
  await render(ui)
  let release!: () => void
  mockGate = new Promise<void>((r) => (release = r))
  const button = await screen.findByRole('button', { name: 'Pass it on' })
  // Both taps land before a re-render, so the second passes the busy check and is
  // turned away by the guard instead. (fireEvent re-renders between taps, so the
  // handler is called twice inside one act.)
  let fiber = (button as unknown as { unstable_fiber: { memoizedProps?: { onPress?: unknown }; return: unknown } })
    .unstable_fiber
  while (typeof fiber.memoizedProps?.onPress !== 'function') fiber = fiber.return as typeof fiber
  const press = fiber.memoizedProps!.onPress as (e?: unknown) => void
  await act(async () => {
    press()
    press()
  })
  await settle()
  expect(screen.getByRole('button', { name: 'WhatsApp' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Pass it on' })).toBeNull()
  mockOver = { ...SAM, passOn: PASS_ON }
  await act(async () => release())
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(await screen.findByText('Passed on ✓ Now share the message with the group.')).toBeTruthy()
})

test('a refused Pass it on goes back and says why', async () => {
  mockOver = { ...SAM, passOn: PASS_OFF }
  mockOpStatus = 400
  mockOpReply = { error: 'rejected', message: 'You can pass it on once the party is over.' }
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Pass it on' }))
  expect(await screen.findByText('You can pass it on once the party is over.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Pass it on' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'WhatsApp' })).toBeNull()
})

test('while passed on, WhatsApp sends the message and logs the share as pass_on', async () => {
  mockOver = { ...SAM, passOn: PASS_ON }
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue()
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'WhatsApp' }))
  await waitFor(() => expect(shares()).toHaveLength(1))
  expect(open).toHaveBeenCalledWith(`https://wa.me/?text=${encodeURIComponent(MESSAGE)}`)
  expect(JSON.parse(String(shares()[0].init.body))).toEqual({ channel: 'whatsapp', surface: 'pass_on' })
})

test('while passed on, Share… opens the share sheet with the message', async () => {
  mockOver = { ...SAM, passOn: PASS_ON }
  const sheet = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined })
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Share…' }))
  await waitFor(() => expect(shares()).toHaveLength(1))
  expect(sheet).toHaveBeenCalledWith({ message: MESSAGE })
  expect(JSON.parse(String(shares()[0].init.body))).toEqual({ channel: 'share_sheet', surface: 'pass_on' })
})

test('Stop passing it on posts false', async () => {
  mockOver = { ...SAM, passOn: PASS_ON }
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Stop passing it on' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/pass-on$/)
  expect(lastBody()).toEqual({ pass_on: 'false' })
  expect(await screen.findByText('Stopped passing it on ✓')).toBeTruthy()
})

test('the next party: who hosts it, and Open shows its guest page on the web', async () => {
  mockOver = { ...SAM, passOn: { on: false, sinceLabel: null, canSet: false }, nextParty: NEXT }
  await render(ui)
  expect(await screen.findByText('Jo is hosting the next one')).toBeTruthy()
  expect(screen.getByText('Winter BBQ')).toBeTruthy()
  // Not passed on and can't be: no button to do it.
  expect(screen.queryByRole('button', { name: 'Pass it on' })).toBeNull()
  await fireEvent.press(screen.getByRole('link', { name: 'Open Winter BBQ' }))
  await waitFor(() => expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(`${SITE_URL}/p/nextpartyab`))
})

test('Remove link asks first, sends the next party, and shows the notice', async () => {
  const notice = 'Removed. Passing it on is now off, so nobody else can pick it up until you switch it back on.'
  mockOpReply = { ok: true, notice }
  mockOver = { ...SAM, passOn: PASS_ON, nextParty: NEXT }
  const alerts: { title: string; message?: string }[] = []
  jest.spyOn(Alert, 'alert').mockImplementation((t, m, buttons) => {
    alerts.push({ title: String(t), message: m ?? undefined })
    alertTitles.push(String(t))
    alertSizes.push(buttons?.length ?? 0)
    buttons?.find((b) => b.text === 'Remove link')?.onPress?.()
  })
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Remove link' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(alerts[0]).toEqual({
    title: 'Remove the link for good?',
    message: 'Your party’s page will stop linking to Winter BBQ. Passing it on will switch off too.',
  })
  expect(ops()[0].url).toMatch(/\/host\/next-party\/hide$/)
  expect(lastBody()).toEqual({ next_slug: 'nextpartyab' })
  expect(await screen.findByText(notice)).toBeTruthy()
})

test('Remove link, cancelled, sends nothing', async () => {
  mockOver = { ...SAM, passOn: PASS_ON, nextParty: NEXT }
  pressing('Cancel')
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Remove link' }))
  await settle()
  expect(ops()).toHaveLength(0)
})

// ---- Find the date ----

const OPT_A = '00000000-0000-4000-8000-00000000000a'
const OPT_B = '00000000-0000-4000-8000-00000000000b'
const OPT_C = '00000000-0000-4000-8000-00000000000c'
const voter = (name: string, n: number) => ({ name, voteId: `00000000-0000-4000-8000-0000000000${n}0`, guestKey: `key-${name}` })
const OPTIONS = [
  { id: OPT_A, startsAt: '2026-12-05T19:00:00.000Z', whenLabel: 'Sat 5 Dec, 7pm', past: false, count: 2, voters: [voter('Sam', 1), voter('Alex', 2)] },
  { id: OPT_B, startsAt: '2026-12-12T19:00:00.000Z', whenLabel: 'Sat 12 Dec, 7pm', past: false, count: 1, voters: [voter('Jo', 3)] },
  { id: OPT_C, startsAt: '2026-11-01T19:00:00.000Z', whenLabel: 'Sun 1 Nov, 7pm', past: true, count: 0, voters: [] },
]
const OPEN = { state: 'open', options: OPTIONS, pickedOptionId: null, voterCount: 3, canPick: true, canAddOption: true, canReopen: false }
const UNDATED = { whenLabel: null, whenRelative: null, startsAtInput: '' }
const PICKED = {
  ...OPEN,
  state: 'picked',
  pickedOptionId: OPT_A,
  canPick: false,
  canAddOption: false,
  canReopen: true,
}
const ITS_ON = 'It’s on! Summer BBQ is on Sat 5 Dec, 7pm. Reply here: https://example.test/p/abcdefghij'

test('an old server (no dateVote) shows no Find the date card, and an undated party no date line', async () => {
  mockOver = UNDATED
  await render(ui)
  await screen.findByText('Summer BBQ')
  expect(screen.queryByText('Find the date')).toBeNull()
  expect(screen.queryByText('Date to be decided')).toBeNull()
})

test('while guests vote: Date to be decided, and every date with its tally and voters', async () => {
  mockOver = { ...UNDATED, dateVote: OPEN }
  await render(ui)
  expect(await screen.findByText('Find the date')).toBeTruthy()
  expect(screen.getByText('Date to be decided')).toBeTruthy()
  expect(screen.getByText('3 guests have voted. Pick a date when you’re ready: guests can reply once it’s set.')).toBeTruthy()
  expect(screen.getByText('Sat 5 Dec, 7pm')).toBeTruthy()
  expect(screen.getByText('2 votes')).toBeTruthy()
  expect(screen.getByText('Sam, Alex')).toBeTruthy()
  expect(screen.getByText('1 vote')).toBeTruthy()
  expect(screen.getByText('No votes yet')).toBeTruthy()
  // A passed date can't be picked.
  expect(screen.getByText('Sun 1 Nov, 7pm · passed')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Pick Sat 5 Dec, 7pm' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Pick Sun 1 Nov, 7pm' })).toBeNull()
})

test('Pick this date posts the option at once (no confirm, like the web)', async () => {
  const alert = jest.spyOn(Alert, 'alert')
  mockOver = { ...UNDATED, dateVote: OPEN }
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Pick Sat 12 Dec, 7pm' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(alert).not.toHaveBeenCalled()
  expect(ops()[0].url).toMatch(/\/host\/dates\/pick$/)
  expect(lastBody()).toEqual({ option_id: OPT_B })
  expect(await screen.findByText('Date set ✓ Now tell the group.')).toBeTruthy()
})

test('a second tap while a pick saves sends nothing more', async () => {
  mockOver = { ...UNDATED, dateVote: OPEN }
  await render(ui)
  let release!: () => void
  mockGate = new Promise<void>((r) => (release = r))
  await fireEvent.press(await screen.findByRole('button', { name: 'Pick Sat 5 Dec, 7pm' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Pick Sat 12 Dec, 7pm' }))
  await act(async () => release())
  await settle()
  expect(ops()).toHaveLength(1)
})

test('Remove asks first, says the votes go with it, and posts the option', async () => {
  const alerts: { title: string; message?: string }[] = []
  jest.spyOn(Alert, 'alert').mockImplementation((t, m, buttons) => {
    alerts.push({ title: String(t), message: m ?? undefined })
    alertTitles.push(String(t))
    alertSizes.push(buttons?.length ?? 0)
    buttons?.at(-1)?.onPress?.()
  })
  mockOver = { ...UNDATED, dateVote: OPEN }
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Remove Sat 5 Dec, 7pm' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(alerts[0]).toEqual({ title: 'Remove this date?', message: 'Remove Sat 5 Dec, 7pm from the dates to vote on? Its 2 votes will be lost.' })
  expect(ops()[0].url).toMatch(/\/host\/dates\/remove$/)
  expect(lastBody()).toEqual({ option_id: OPT_A })
  expect(await screen.findByText('Date removed ✓')).toBeTruthy()
})

test('Remove, cancelled, sends nothing; and the last date has no Remove', async () => {
  pressing('Cancel')
  mockOver = { ...UNDATED, dateVote: OPEN }
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Remove Sat 12 Dec, 7pm' }))
  await settle()
  expect(ops()).toHaveLength(0)
  mockOver = { ...UNDATED, dateVote: { ...OPEN, options: [OPTIONS[0]] } }
  await screen.unmount()
  await render(ui)
  await screen.findByText('Find the date')
  expect(screen.queryByRole('button', { name: 'Remove Sat 5 Dec, 7pm' })).toBeNull()
})

// Sam voted on both dates: one person, one row, one removal (the server purges every
// vote that guest holds from any one vote id).
const SAM_TWICE = [
  { ...OPTIONS[0], voters: [{ name: 'Sam', voteId: 'vote-sam-a', guestKey: 'key-Sam' }, voter('Alex', 2)] },
  { ...OPTIONS[1], voters: [{ name: 'Sam', voteId: 'vote-sam-b', guestKey: 'key-Sam' }] },
  OPTIONS[2],
]

test('each voter is listed once, and Remove asks first then posts their vote id', async () => {
  const alerts: { title: string; message?: string }[] = []
  jest.spyOn(Alert, 'alert').mockImplementation((t, m, buttons) => {
    alerts.push({ title: String(t), message: m ?? undefined })
    alertTitles.push(String(t))
    alertSizes.push(buttons?.length ?? 0)
    buttons?.at(-1)?.onPress?.()
  })
  mockOver = { ...UNDATED, dateVote: { ...OPEN, options: SAM_TWICE } }
  await render(ui)
  expect(await screen.findAllByRole('button', { name: /^Remove .* from the party$/ })).toHaveLength(2)
  await fireEvent.press(screen.getByRole('button', { name: 'Remove Sam from the party' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(alerts[0].title).toBe('Remove Sam?')
  expect(ops()[0].url).toMatch(/\/host\/guests\/remove$/)
  expect(lastBody()).toEqual({ vote_id: 'vote-sam-a' })
  expect(await screen.findByText('Removed from the party ✓')).toBeTruthy()
})

test('Remove a voter, cancelled, sends nothing; with no votes yet there is nobody to remove', async () => {
  pressing('Cancel')
  mockOver = { ...UNDATED, dateVote: { ...OPEN, options: SAM_TWICE } }
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Remove Alex from the party' }))
  await settle()
  expect(ops()).toHaveLength(0)
  mockOver = { ...UNDATED, dateVote: { ...OPEN, options: OPTIONS.map((o) => ({ ...o, voters: [] })) } }
  await screen.unmount()
  await render(ui)
  await screen.findByText('Find the date')
  expect(screen.queryByRole('button', { name: /from the party$/ })).toBeNull()
})

test('Offer another date posts its wall-clock and clears the field', async () => {
  mockOver = { ...UNDATED, dateVote: OPEN }
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Add date' }))
  expect(await screen.findByText('Choose a date and time to offer.')).toBeTruthy()
  expect(ops()).toHaveLength(0)
  await fireEvent.press(screen.getByRole('button', { name: 'Offer another date' }))
  await act(async () => screen.getByTestId('native-picker').props.onChange({}, new Date(2026, 11, 19, 19, 30)))
  await fireEvent.press(screen.getByRole('button', { name: 'Add date' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/dates$/)
  expect(lastBody()).toEqual({ starts_at: '2026-12-19T19:30' })
  expect(await screen.findByText('Date added ✓')).toBeTruthy()
  const shown = screen
    .getAllByLabelText('Offer another date')
    .map((n) => n.props.value)
    .find((v) => v !== undefined)
  expect(shown).toBe('')
})

test('offering an early date asks first; "Change time" keeps it unsent', async () => {
  mockOver = { ...UNDATED, dateVote: OPEN }
  pressing('Change time')
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Offer another date' }))
  await act(async () => screen.getByTestId('native-picker').props.onChange({}, new Date(2026, 11, 19, 5, 0)))
  await fireEvent.press(screen.getByRole('button', { name: 'Add date' }))
  expect(alertTitles).toContain('Start at 05:00?')
  expect(ops()).toHaveLength(0)
  pressing('last')
  await fireEvent.press(screen.getByRole('button', { name: 'Add date' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(lastBody()).toEqual({ starts_at: '2026-12-19T05:00' })
})

test('with six dates (or a date picked) there is nothing to add', async () => {
  mockOver = { ...UNDATED, dateVote: { ...OPEN, canAddOption: false } }
  await render(ui)
  await screen.findByText('Find the date')
  expect(screen.queryByRole('button', { name: 'Add date' })).toBeNull()
})

test('every date passed: the card says so and nothing can be picked', async () => {
  mockOver = { ...UNDATED, dateVote: { ...OPEN, state: 'closed', canPick: false, options: [OPTIONS[2]] } }
  await render(ui)
  expect(await screen.findByText('Every date offered has passed. Offer a new one, or set the date in Settings.')).toBeTruthy()
  expect(screen.queryByText('Pick this date')).toBeNull()
})

test('once picked: It’s on!, the message to share, and Reopen the vote', async () => {
  mockOver = { dateVote: PICKED, whenLabel: 'Sat 5 Dec, 7pm', whenRelative: 'in 13 days' }
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue()
  await render(ui)
  expect(await screen.findByText('It’s on!')).toBeTruthy()
  expect(screen.getByText('Summer BBQ is on Sat 5 Dec, 7pm. Send this to the group so they can reply.')).toBeTruthy()
  expect(screen.getByText(ITS_ON)).toBeTruthy()
  expect(screen.queryByText('Date to be decided')).toBeNull()
  expect(screen.queryByRole('button', { name: /^Pick / })).toBeNull()
  await fireEvent.press(screen.getByRole('button', { name: 'WhatsApp' }))
  await waitFor(() => expect(shares()).toHaveLength(1))
  expect(open).toHaveBeenCalledWith(`https://wa.me/?text=${encodeURIComponent(ITS_ON)}`)
  // Logged as an ordinary share, as the web's ShareButtons does.
  expect(JSON.parse(String(shares()[0].init.body))).toEqual({ channel: 'whatsapp' })
  await fireEvent.press(screen.getByRole('button', { name: 'Reopen the vote' }))
  await waitFor(() => expect(ops()).toHaveLength(1))
  expect(ops()[0].url).toMatch(/\/host\/dates\/reopen$/)
  expect(lastBody()).toEqual({})
  expect(await screen.findByText('Vote reopened ✓ Guests can tick dates again.')).toBeTruthy()
})

test('once picked, Copy message copies the It’s on! message; no Reopen when every date has passed', async () => {
  mockOver = { dateVote: { ...PICKED, canReopen: false }, whenLabel: 'Sat 5 Dec, 7pm' }
  const sheet = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined })
  await render(ui)
  await fireEvent.press(await screen.findByRole('button', { name: 'Share…' }))
  await waitFor(() => expect(sheet).toHaveBeenCalledWith({ message: ITS_ON }))
  await fireEvent.press(screen.getByRole('button', { name: 'Copy message' }))
  expect(await screen.findByRole('button', { name: 'Copied!' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Reopen the vote' })).toBeNull()
})

test('a party that is over shows no Find the date card', async () => {
  mockOver = { ...UNDATED, isOver: true, dateVote: { ...OPEN, state: 'closed', canPick: false } }
  await render(ui)
  await screen.findByText('Summer BBQ')
  expect(screen.queryByText('Find the date')).toBeNull()
})
