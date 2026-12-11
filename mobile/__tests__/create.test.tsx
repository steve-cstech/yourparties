import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { Alert } from 'react-native'

jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())
// The iOS inline picker, as a view carrying its props, so a test can pick a date
// through its onChange.
jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = require('react-native')
  return {
    __esModule: true,
    default: (props: object) => <View testID="native-picker" {...props} />,
    DateTimePickerAndroid: { open: jest.fn() },
  }
})
const mockParams: { from?: string } = {}
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => mockParams,
}))
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }))
const mockOpenOnWeb = jest.fn()
jest.mock('../src/links', () => ({ ...jest.requireActual('../src/links'), openOnWeb: (...a: unknown[]) => mockOpenOnWeb(...a) }))

type Call = { url: string; init: RequestInit }
const mockCalls: Call[] = []
let mockGate: Promise<void> | null = null
let mockRoutes: Record<string, { status?: number; body: unknown }> = {}
jest.mock('../src/api', () => {
  const actual = jest.requireActual('../src/api')
  const fake = (async (url: RequestInfo | URL, init?: RequestInit) => {
    mockCalls.push({ url: String(url), init: init ?? {} })
    if (String(url).endsWith('/host') && mockGate) await mockGate
    const hit = Object.entries(mockRoutes).find(([path]) => String(url).endsWith(path))
    return new Response(JSON.stringify(hit?.[1].body ?? {}), { status: hit?.[1].status ?? 200 })
  }) as typeof fetch
  return { ...actual, api: actual.createApi('https://example.test', fake) }
})

import { router } from 'expo-router'
import * as SecureStore from 'expo-secure-store'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import Create from '../app/create'
import { deviceTimeZone, ukWhen, wallClock } from '../src/dates'
import * as Clipboard from 'expo-clipboard'
import * as secure from '../src/secure'
import { getHostLinks, saveHostLink } from '../src/secure'
import { hostUrlFor } from '../src/links'
import { SessionProvider } from '../src/session'

const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
const TOKEN = 'h'.repeat(43)
const ui = (
  <SafeAreaProvider initialMetrics={metrics}>
    <SessionProvider>
      <Create />
    </SessionProvider>
  </SafeAreaProvider>
)
const created = { slug: 'newslug', hostToken: 'n'.repeat(43), guestUrl: 'g', hostUrl: 'h' }
const posts = () => mockCalls.filter((c) => c.url.endsWith('/parties') && c.init.method === 'POST')

beforeEach(() => {
  store.clear()
  mockCalls.length = 0
  mockRoutes = {}
  mockGate = null
  delete mockParams.from
  jest.clearAllMocks()
  jest.restoreAllMocks()
})

test('posts the form fields as strings with the template', async () => {
  mockRoutes['/parties'] = { status: 201, body: created }
  await render(ui)
  await fireEvent.changeText(await screen.findByLabelText('Title'), "Sam's 30th")
  await fireEvent.press(screen.getByRole('button', { name: 'Birthday' }))
  await fireEvent.changeText(screen.getByLabelText('Rough headcount'), '12')
  await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  await waitFor(() => expect(router.replace).toHaveBeenCalled())
  expect(JSON.parse(String(posts()[0].init.body))).toEqual({
    title: "Sam's 30th",
    template_key: 'birthday',
    headcount_est: '12',
    // Sent with every create, dated or not: a dateless party still starts in the phone's zone.
    time_zone: deviceTimeZone(),
  })
  expect(await getHostLinks()).toEqual([{ slug: 'newslug', hostToken: created.hostToken }])
  expect(router.replace).toHaveBeenCalledWith({ pathname: '/party/[slug]/created', params: { slug: 'newslug' } })
})

test('host this again preselects the origin template and sends the origin link', async () => {
  mockParams.from = 'abcdefghij'
  await saveHostLink({ slug: 'abcdefghij', hostToken: TOKEN })
  mockRoutes['/parties/abcdefghij/host'] = {
    body: { templateKey: 'birthday', details: { title: 'Last year', location_text: 'Pub' } },
  }
  mockRoutes['/parties'] = { status: 201, body: created }
  await render(ui)
  await waitFor(async () => expect((await screen.findByLabelText('Title')).props.value).toBe('Last year'))
  expect(screen.getByLabelText('Where').props.value).toBe('Pub')
  await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  await waitFor(() => expect(router.replace).toHaveBeenCalled())
  const post = posts()[0]
  expect(JSON.parse(String(post.init.body))).toMatchObject({ template_key: 'birthday', from: 'abcdefghij', title: 'Last year' })
  expect((post.init.headers as Record<string, string>)['x-host-token']).toBe(TOKEN)
})

test('a blank title is caught before any request', async () => {
  await render(ui)
  await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  expect(await screen.findByText('Give your party a title.')).toBeTruthy()
  expect(mockCalls).toHaveLength(0)
})

test('captcha_required offers to finish on the web', async () => {
  mockRoutes['/parties'] = { status: 429, body: { error: 'captcha_required', message: 'Finish this one at the web.' } }
  await render(ui)
  await fireEvent.changeText(await screen.findByLabelText('Title'), 'X')
  await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  await fireEvent.press(await screen.findByRole('button', { name: 'Finish on the web' }))
  expect(mockOpenOnWeb).toHaveBeenCalledWith(expect.stringMatching(/\/create$/))
  expect(screen.getByText('Finish this one at the web.')).toBeTruthy()
})

test('invalid_request shows the first issue', async () => {
  mockRoutes['/parties'] = {
    status: 400,
    body: { error: 'invalid_request', message: 'Some fields need fixing.', issues: [{ field: 'title', message: 'Title is too long' }] },
  }
  await render(ui)
  await fireEvent.changeText(await screen.findByLabelText('Title'), 'X')
  await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  expect(await screen.findByText('Title is too long')).toBeTruthy()
})

test('host this again: Create is disabled until the origin view loads', async () => {
  mockParams.from = 'abcdefghij'
  await saveHostLink({ slug: 'abcdefghij', hostToken: TOKEN })
  let release!: () => void
  mockGate = new Promise<void>((r) => (release = r))
  mockRoutes['/parties/abcdefghij/host'] = {
    body: { templateKey: 'birthday', details: { title: 'Last year', location_text: null } },
  }
  await render(ui)
  const btn = await screen.findByRole('button', { name: 'Create party' })
  expect(btn.props.accessibilityState.disabled).toBe(true)
  await fireEvent.press(btn)
  expect(posts()).toHaveLength(0)
  release()
  await waitFor(async () =>
    expect((await screen.findByRole('button', { name: 'Create party' })).props.accessibilityState.disabled).toBe(false),
  )
})

test('host this again: a failed origin load shows the error and posts nothing', async () => {
  mockParams.from = 'abcdefghij'
  mockRoutes['/parties/abcdefghij/host'] = { status: 500, body: { error: 'server_error', message: 'x' } }
  await render(ui)
  expect(await screen.findByText("Couldn't load that party.")).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Create party' }).props.accessibilityState.disabled).toBe(true)
  await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  expect(posts()).toHaveLength(0)
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
})

test('says creating a party means agreeing to the Terms, and opens them in the app', async () => {
  await render(ui)
  expect(await screen.findByText(/By creating a party you agree to our/)).toBeTruthy()
  await fireEvent.press(screen.getByRole('link', { name: 'Terms' }))
  expect(mockOpenOnWeb).toHaveBeenCalledWith(expect.stringMatching(/\/terms$/))
})

// ---- "Find the date" ----

const VOTE = 'Not sure when? Let guests vote'
const inDays = (d: number) => {
  const t = new Date(Date.now() + d * 864e5)
  return new Date(t.getFullYear(), t.getMonth(), t.getDate(), 19, 0)
}
// What a date row's field shows.
const shownDate = (label: string) =>
  screen
    .getAllByLabelText(label)
    .map((n) => n.props.value)
    .find((v) => v !== undefined)
// Opens a date row's picker, picks, and closes it again.
async function pick(label: string, d: Date) {
  await fireEvent.press(screen.getByRole('button', { name: label }))
  await act(async () => screen.getByTestId('native-picker').props.onChange({}, d))
  await fireEvent.press(screen.getByRole('button', { name: label }))
}

test('letting guests vote swaps When for two date rows and sends them as date_options', async () => {
  mockRoutes['/parties'] = { status: 201, body: created }
  await render(ui)
  await fireEvent.changeText(await screen.findByLabelText('Title'), 'When suits?')
  expect(screen.getByRole('button', { name: 'When' })).toBeTruthy()
  await fireEvent(screen.getByLabelText(VOTE), 'valueChange', true)
  expect(screen.queryByRole('button', { name: 'When' })).toBeNull()
  expect(screen.getByText('Offer two to six. Guests tick every date that works, then you pick one.')).toBeTruthy()
  // Two rows, and neither can go below two.
  expect(screen.getByRole('button', { name: 'Date 1' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Date 2' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Remove date 1' })).toBeNull()
  await pick('Date 1', inDays(9))
  await pick('Date 2', inDays(3))
  await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  await waitFor(() => expect(router.replace).toHaveBeenCalled())
  const body = JSON.parse(String(posts()[0].init.body))
  expect(body).toEqual({
    title: 'When suits?',
    template_key: 'bbq',
    date_options: `${wallClock(inDays(9))},${wallClock(inDays(3))}`,
    // The picked times are on the phone's clock, so the server reads them in its zone.
    time_zone: deviceTimeZone(),
  })
})

test('a picked When goes with the phone’s time zone', async () => {
  mockRoutes['/parties'] = { status: 201, body: created }
  await render(ui)
  await fireEvent.changeText(await screen.findByLabelText('Title'), 'Zoned')
  await pick('When', inDays(4))
  await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  await waitFor(() => expect(posts()).toHaveLength(1))
  const body = JSON.parse(String(posts()[0].init.body))
  expect(body.starts_at).toBe(wallClock(inDays(4)))
  expect(body.time_zone).toBe(deviceTimeZone())
  expect(typeof body.time_zone).toBe('string')
})

test('the single When date is not sent while guests vote', async () => {
  mockRoutes['/parties'] = { status: 201, body: created }
  await render(ui)
  await fireEvent.changeText(await screen.findByLabelText('Title'), 'X')
  await pick('When', inDays(4))
  await fireEvent(screen.getByLabelText(VOTE), 'valueChange', true)
  await pick('Date 1', inDays(5))
  await pick('Date 2', inDays(6))
  await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  await waitFor(() => expect(posts()).toHaveLength(1))
  expect(JSON.parse(String(posts()[0].init.body))).not.toHaveProperty('starts_at')
})

test('rows can be added up to six and removed down to two', async () => {
  await render(ui)
  await fireEvent(await screen.findByLabelText(VOTE), 'valueChange', true)
  for (let n = 3; n <= 6; n++) {
    await fireEvent.press(screen.getByRole('button', { name: '+ Add another date' }))
    expect(screen.getByRole('button', { name: `Date ${n}` })).toBeTruthy()
  }
  expect(screen.queryByRole('button', { name: '+ Add another date' })).toBeNull()
  await pick('Date 3', inDays(3))
  // Removing a row takes that row's date, not another's.
  await fireEvent.press(screen.getByRole('button', { name: 'Remove date 2' }))
  expect(screen.queryByRole('button', { name: 'Date 6' })).toBeNull()
  expect(shownDate('Date 2')).toBe(ukWhen(inDays(3)))
  for (const n of [5, 4, 3]) await fireEvent.press(screen.getByRole('button', { name: `Remove date ${n}` }))
  expect(screen.queryByRole('button', { name: 'Remove date 1' })).toBeNull()
  expect(screen.getByRole('button', { name: '+ Add another date' })).toBeTruthy()
})

test('fewer than two dates is caught before any request', async () => {
  await render(ui)
  await fireEvent.changeText(await screen.findByLabelText('Title'), 'X')
  await fireEvent(screen.getByLabelText(VOTE), 'valueChange', true)
  await pick('Date 1', inDays(3))
  await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  expect(await screen.findByText('Offer at least two dates to vote on.')).toBeTruthy()
  expect(posts()).toHaveLength(0)
})

test('the same date twice is caught before any request', async () => {
  await render(ui)
  await fireEvent.changeText(await screen.findByLabelText('Title'), 'X')
  await fireEvent(screen.getByLabelText(VOTE), 'valueChange', true)
  await pick('Date 1', inDays(3))
  await pick('Date 2', inDays(3))
  await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  expect(await screen.findByText('Offer each date only once.')).toBeTruthy()
  expect(posts()).toHaveLength(0)
})

test('a date past on the phone is sent: the server reads it as UK time and decides', async () => {
  mockRoutes['/parties'] = {
    status: 400,
    body: { error: 'invalid_request', message: 'Some fields need fixing.', issues: [{ field: 'date_options', message: 'Pick dates in the future.' }] },
  }
  await render(ui)
  await fireEvent.changeText(await screen.findByLabelText('Title'), 'X')
  await fireEvent(screen.getByLabelText(VOTE), 'valueChange', true)
  await pick('Date 1', inDays(-2))
  await pick('Date 2', inDays(3))
  await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  expect(await screen.findByText('Pick dates in the future.')).toBeTruthy()
  expect(posts()).toHaveLength(1)
})

test('the server refusing the dates shows its message', async () => {
  mockRoutes['/parties'] = {
    status: 400,
    body: { error: 'invalid_request', message: 'Some fields need fixing.', issues: [{ field: 'date_options', message: 'Pick dates in the future.' }] },
  }
  await render(ui)
  await fireEvent.changeText(await screen.findByLabelText('Title'), 'X')
  await fireEvent(screen.getByLabelText(VOTE), 'valueChange', true)
  await pick('Date 1', inDays(3))
  await pick('Date 2', inDays(4))
  await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  expect(await screen.findByText('Pick dates in the future.')).toBeTruthy()
})

// The party is made on the server, but the phone couldn't keep its host link (secure
// storage failed). The link was shown nowhere else yet, so a retry, then a way to copy it.
describe('when the host link cannot be kept on the phone', () => {
  const MADE = 'Your party is made, but this phone couldn\'t keep its host link. Copy it now and keep it somewhere safe.'
  async function fillAndCreate() {
    await render(ui)
    await fireEvent.changeText(await screen.findByLabelText('Title'), 'Garden bash')
    await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
  }

  test('one failed save is retried, and the host goes on as normal', async () => {
    mockRoutes['/parties'] = { status: 201, body: created }
    const save = jest.spyOn(secure, 'saveHostLink').mockRejectedValueOnce(new Error('keychain locked'))
    await fillAndCreate()
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith({ pathname: '/party/[slug]/created', params: { slug: 'newslug' } }))
    expect(save).toHaveBeenCalledTimes(2)
    expect(posts()).toHaveLength(1)
    expect(screen.queryByText(MADE)).toBeNull()
  })

  test('two failed saves show the host link to copy, not the generic error, and stop Create', async () => {
    mockRoutes['/parties'] = { status: 201, body: created }
    jest.spyOn(secure, 'saveHostLink').mockRejectedValue(new Error('keychain locked'))
    await fillAndCreate()
    expect(await screen.findByText(MADE)).toBeTruthy()
    expect(screen.queryByText('Something went wrong. Please try again.')).toBeNull()
    expect(router.replace).not.toHaveBeenCalled()
    // Pressing Create again would make a second party.
    const create = screen.getByRole('button', { name: 'Create party' })
    expect(create.props.accessibilityState.disabled).toBe(true)
    await fireEvent.press(create)
    expect(posts()).toHaveLength(1)
    await fireEvent.press(screen.getByRole('button', { name: 'Copy host link' }))
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(hostUrlFor('newslug', created.hostToken))
    expect(await screen.findByRole('button', { name: 'Copied!' })).toBeTruthy()
  })

  test('a signed-in host still has the account re-read, since the account owns the party', async () => {
    store.set('yp.session', 's'.repeat(43))
    mockRoutes['/parties'] = { status: 201, body: created }
    mockRoutes['/me'] = { body: { email: 'a@b.co', parties: [] } }
    jest.spyOn(secure, 'saveHostLink').mockRejectedValue(new Error('keychain locked'))
    await fillAndCreate()
    await screen.findByText(MADE)
    const urls = mockCalls.map((c) => c.url)
    const meAfterCreate = urls.slice(urls.findIndex((u) => u.endsWith('/parties')) + 1).filter((u) => u.endsWith('/me'))
    expect(meAfterCreate.length).toBeGreaterThan(0)
  })
})

// ---- "Start at 05:00?" ----

const atHour = (d: number, h: number) => {
  const t = inDays(d)
  return new Date(t.getFullYear(), t.getMonth(), t.getDate(), h, 0)
}
// Answers each Alert with the named button and records its title.
function answering(button: 'Change time' | 'last') {
  const titles: string[] = []
  jest.spyOn(Alert, 'alert').mockImplementation((t, _m, buttons) => {
    titles.push(String(t))
    const b = button === 'last' ? buttons?.at(-1) : buttons?.find((x) => x.text === button)
    b?.onPress?.()
  })
  return titles
}

describe('a time before 07:00', () => {
  afterEach(() => jest.restoreAllMocks())

  test('asks first; "Change time" sends nothing', async () => {
    mockRoutes['/parties'] = { status: 201, body: created }
    const titles = answering('Change time')
    await render(ui)
    await fireEvent.changeText(await screen.findByLabelText('Title'), 'Early')
    await pick('When', atHour(4, 5))
    await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
    expect(titles).toEqual(['Start at 05:00?'])
    expect(posts()).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Create party' }).props.accessibilityState.disabled).toBeFalsy()
  })

  test('"Yes, 05:00" sends the time as picked', async () => {
    mockRoutes['/parties'] = { status: 201, body: created }
    const titles = answering('last')
    await render(ui)
    await fireEvent.changeText(await screen.findByLabelText('Title'), 'Early')
    await pick('When', atHour(4, 5))
    await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(titles).toEqual(['Start at 05:00?'])
    expect(JSON.parse(String(posts()[0].init.body)).starts_at).toBe(wallClock(atHour(4, 5)))
  })

  test('an evening party is not asked', async () => {
    mockRoutes['/parties'] = { status: 201, body: created }
    const titles = answering('Change time')
    await render(ui)
    await fireEvent.changeText(await screen.findByLabelText('Title'), 'Evening')
    await pick('When', atHour(4, 19))
    await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(titles).toEqual([])
  })

  test('a vote list with one early row asks about that row', async () => {
    mockRoutes['/parties'] = { status: 201, body: created }
    const titles = answering('Change time')
    await render(ui)
    await fireEvent.changeText(await screen.findByLabelText('Title'), 'When suits?')
    await fireEvent(screen.getByLabelText(VOTE), 'valueChange', true)
    await pick('Date 1', atHour(5, 19))
    await pick('Date 2', atHour(6, 5))
    await fireEvent.press(screen.getByRole('button', { name: 'Create party' }))
    expect(titles).toEqual(['Start at 05:00?'])
    expect(posts()).toHaveLength(0)
  })
})
