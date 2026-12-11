import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { Alert, AppState, Linking } from 'react-native'
import { act } from '@testing-library/react-native'
import * as WebBrowser from 'expo-web-browser'

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'dismiss' })) }))
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0.0' } } }))

jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())
jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), back: jest.fn() } }))
// The phone's notification state (src/push.ts is tested on its own): what the
// Account switch shows and what turning it on answers.
let mockNotif: 'on' | 'off' | 'denied' | 'unavailable' = 'off'
let mockTurnOn: 'on' | 'off' | 'denied' | 'unavailable' | 'unreachable' = 'on'
let mockCheckFails = false
jest.mock('../src/push', () => ({
  currentNotifications: jest.fn(async () => {
    if (mockCheckFails) throw new Error('offline')
    return mockNotif
  }),
  setNotifications: jest.fn(async (_s: string, on: boolean) => {
    if (on && mockTurnOn === 'unreachable') throw new Error("Couldn't reach the notification service. Try again.")
    return on ? mockTurnOn : 'off'
  }),
  TOKEN_UNREACHABLE: "Couldn't reach the notification service. Try again.",
  syncDevice: jest.fn(async () => null),
}))

let mockRoutes: Record<string, { status?: number; body: unknown }> = {}
jest.mock('../src/api', () => {
  const actual = jest.requireActual('../src/api')
  const fake = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} `
    const hit = Object.entries(mockRoutes)
      .sort(([a], [b]) => Number(b.includes(' ')) - Number(a.includes(' ')))
      .find(([path]) => (path.includes(' ') ? path === key + String(url).replace('https://example.test/api/app/v1', '') : String(url).endsWith(path)))
    return new Response(JSON.stringify(hit?.[1].body ?? {}), { status: hit?.[1].status ?? 200 })
  }) as typeof fetch
  return { ...actual, api: actual.createApi('https://example.test', fake) }
})

import { SafeAreaProvider } from 'react-native-safe-area-context'
import * as SecureStore from 'expo-secure-store'
import Account from '../app/account'
import DeleteAccount from '../app/account/delete'
import { getHostLinks, getSession, saveHostLink, setSession } from '../src/secure'
import { SessionProvider } from '../src/session'
import { SITE_URL } from '../src/config'

const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
const SESSION = 's'.repeat(43)
const TOKEN = 'h'.repeat(43)

beforeEach(async () => {
  mockCheckFails = false
  mockNotif = 'off'
  mockTurnOn = 'on'
  store.clear()
  await setSession(SESSION)
  mockRoutes = { '/me': { body: { email: 'a@b.co', parties: [] } } }
})

test('saving held parties reports the ones another account owns', async () => {
  await saveHostLink({ slug: 'aaaa', hostToken: TOKEN })
  await saveHostLink({ slug: 'bbbb', hostToken: 'k'.repeat(43) })
  await render(<SafeAreaProvider initialMetrics={metrics}><SessionProvider><Account /></SessionProvider></SafeAreaProvider>)
  expect(await screen.findByText('Signed in as a@b.co')).toBeTruthy()
  mockRoutes['/me/attach'] = { status: 409, body: { error: 'already_owned', message: 'x' } }
  await fireEvent.press(await screen.findByRole('button', { name: 'Save 2 held parties to this account' }))
  expect(await screen.findByText('2 belong to another account.')).toBeTruthy()
})

test('the delete button stays disabled until DELETE is typed', async () => {
  await render(<SafeAreaProvider initialMetrics={metrics}><SessionProvider><DeleteAccount /></SessionProvider></SafeAreaProvider>)
  const field = await screen.findByLabelText('Type DELETE to confirm')
  const button = () => screen.getByRole('button', { name: 'Delete my account' })
  expect(button().props.accessibilityState.disabled).toBe(true)
  await fireEvent.changeText(field, 'delete')
  expect(button().props.accessibilityState.disabled).toBe(true)
  await fireEvent.changeText(field, 'DELETE')
  expect(button().props.accessibilityState.disabled).toBe(false)
})

test('a reauth error tells the user to sign in again', async () => {
  await render(<SafeAreaProvider initialMetrics={metrics}><SessionProvider><DeleteAccount /></SessionProvider></SafeAreaProvider>)
  mockRoutes['DELETE /me'] = { status: 403, body: { error: 'reauth', message: 'x' } }
  await fireEvent.changeText(await screen.findByLabelText('Type DELETE to confirm'), 'DELETE')
  await fireEvent.press(screen.getByRole('button', { name: 'Delete my account' }))
  expect(await screen.findByText('Sign in again, then delete within 10 minutes.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
})

test("deleting the account forgets the host links of the parties it owned, and keeps the others", async () => {
  await saveHostLink({ slug: 'aaaa', hostToken: TOKEN })
  await saveHostLink({ slug: 'bbbb', hostToken: 'k'.repeat(43) })
  mockRoutes['/me'] = {
    body: {
      email: 'a@b.co',
      parties: [{ title: 'Mine', guest_slug: 'aaaa', starts_at: '2099-01-01T10:00:00Z', going_count: 0, open_items: 0, photo_count: 0 }],
    },
  }
  mockRoutes['DELETE /me'] = { body: { ok: true, partiesDeleted: 1, appleManual: false } }
  await render(<SafeAreaProvider initialMetrics={metrics}><SessionProvider><DeleteAccount /></SessionProvider></SafeAreaProvider>)
  // Wait for /me to fill the session's parties before deleting.
  expect(await screen.findByText('Mine: 0 going')).toBeTruthy()
  await fireEvent.changeText(await screen.findByLabelText('Type DELETE to confirm'), 'DELETE')
  await fireEvent.press(screen.getByRole('button', { name: 'Delete my account' }))
  expect(await screen.findByText('Your account and its parties are gone.')).toBeTruthy()
  expect((await getHostLinks()).map((l) => l.slug)).toEqual(['bbbb'])
  expect(await getSession()).toBeNull()
})

const account = () => (
  <SafeAreaProvider initialMetrics={metrics}>
    <SessionProvider>
      <Account />
    </SessionProvider>
  </SafeAreaProvider>
)

test('the Notifications switch shows where this phone stands and turns on', async () => {
  mockNotif = 'on'
  await render(account())
  const sw = await screen.findByLabelText('Notifications')
  await waitFor(() => expect(sw.props.value).toBe(true))
})

test('turning notifications on when the phone refuses points to Settings', async () => {
  mockTurnOn = 'denied'
  await render(account())
  await fireEvent(await screen.findByLabelText('Notifications'), 'valueChange', true)
  expect(await screen.findByText('Notifications are off for YourParties. Turn them on in Settings.')).toBeTruthy()
  const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined)
  await fireEvent.press(screen.getByRole('button', { name: 'Open Settings' }))
  expect(open).toHaveBeenCalled()
})

test('a build with no notification setup says so instead of a switch', async () => {
  mockNotif = 'unavailable'
  await render(account())
  expect(await screen.findByText("Notifications aren't available in this version of the app.")).toBeTruthy()
  expect(screen.queryByLabelText('Notifications')).toBeNull()
})

test('if the notification service cannot be reached, the switch stays and says to try again', async () => {
  mockTurnOn = 'unreachable'
  await render(account())
  await fireEvent(await screen.findByLabelText('Notifications'), 'valueChange', true)
  expect(await screen.findByText("Couldn't reach the notification service. Try again.")).toBeTruthy()
  expect(screen.getByLabelText('Notifications')).toBeTruthy()
})

test('account links privacy, terms and shows the version', async () => {
  await render(<SafeAreaProvider initialMetrics={metrics}><SessionProvider><Account /></SessionProvider></SafeAreaProvider>)
  await fireEvent.press(await screen.findByRole('button', { name: 'Privacy policy' }))
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(`${SITE_URL}/privacy`)
  await fireEvent.press(screen.getByRole('button', { name: 'Terms' }))
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(`${SITE_URL}/terms`)
  expect(screen.getByText('YourParties 1.0.0')).toBeTruthy()
})

test('two quick taps on the switch save once', async () => {
  const { setNotifications } = jest.requireMock('../src/push')
  setNotifications.mockClear()
  await render(account())
  const sw = await screen.findByLabelText('Notifications')
  await waitFor(() => expect(sw.props.disabled).toBeFalsy())
  // The first save is still in flight when the second tap lands.
  let release: () => void = () => {}
  setNotifications.mockImplementationOnce(() => new Promise((r) => (release = () => r('on'))))
  await fireEvent(sw, 'valueChange', true)
  await fireEvent(sw, 'valueChange', true)
  await act(async () => release())
  await waitFor(() => expect(screen.getByLabelText('Notifications').props.value).toBe(true))
  expect(setNotifications).toHaveBeenCalledTimes(1)
})

test("a failed check says so, offers Try again, and the switch isn't a confident off", async () => {
  mockCheckFails = true
  await render(account())
  expect(await screen.findByText("Couldn't check notifications. Try again.")).toBeTruthy()
  const sw = screen.getByLabelText('Notifications')
  expect(sw.props.value).toBe(false)
  expect(sw.props.disabled).toBe(true)
  mockCheckFails = false
  mockNotif = 'on'
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(screen.queryByText("Couldn't check notifications. Try again.")).toBeNull())
  await waitFor(() => expect(screen.getByLabelText('Notifications').props.value).toBe(true))
})

test('coming back from Settings re-checks: refused then granted shows the switch on', async () => {
  let onChange: (s: string) => void = () => {}
  const remove = jest.fn()
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, h: (s: string) => void) => {
    onChange = h
    return { remove }
  }) as never)
  mockNotif = 'denied'
  const view = await render(account())
  expect(await screen.findByText('Notifications are off for YourParties. Turn them on in Settings.')).toBeTruthy()
  mockNotif = 'on'
  await act(async () => onChange('active'))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Open Settings' })).toBeNull())
  expect(screen.getByLabelText('Notifications').props.value).toBe(true)
  await view.unmount()
  expect(remove).toHaveBeenCalled()
  spy.mockRestore()
})

test('a re-check that fires while a toggle is saving does not overwrite it', async () => {
  let onChange: (s: string) => void = () => {}
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, h: (s: string) => void) => {
    onChange = h
    return { remove: jest.fn() }
  }) as never)
  const { setNotifications, currentNotifications } = jest.requireMock('../src/push')
  mockNotif = 'off'
  await render(account())
  const sw = await screen.findByLabelText('Notifications')
  await waitFor(() => expect(sw.props.disabled).toBeFalsy())
  let release: () => void = () => {}
  setNotifications.mockImplementationOnce(() => new Promise((r) => (release = () => r('on'))))
  await fireEvent(sw, 'valueChange', true)
  currentNotifications.mockClear()
  // The OS permission dialog closes: the app is active again mid-save.
  mockCheckFails = true
  await act(async () => onChange('active'))
  expect(currentNotifications).not.toHaveBeenCalled()
  await act(async () => release())
  await waitFor(() => expect(screen.getByLabelText('Notifications').props.value).toBe(true))
  expect(screen.queryByText("Couldn't check notifications. Try again.")).toBeNull()
  spy.mockRestore()
})

// Signing out ends the account's session on this phone, but a held host link works
// alone. So when the phone holds any, the host is asked whether to remove them too,
// and told plainly when one isn't saved to the account (this phone may hold its only
// copy). Never removed without asking.
describe('signing out with host links on the phone', () => {
  const asked: { title: string; message: string; buttons: string[] }[] = []
  // Each Alert is recorded and the named button pressed.
  function answering(button: string) {
    asked.length = 0
    return jest.spyOn(Alert, 'alert').mockImplementation((t, m, buttons) => {
      asked.push({ title: String(t), message: String(m), buttons: (buttons ?? []).map((b) => String(b.text)) })
      buttons?.find((b) => b.text === button)?.onPress?.()
    })
  }
  const signedOut = () => screen.findByText("You're not signed in.")
  const ownsAaaa = () => {
    mockRoutes['/me'] = {
      body: {
        email: 'a@b.co',
        parties: [{ title: 'Mine', guest_slug: 'aaaa', starts_at: null, going_count: 0, open_items: 0, photo_count: 0 }],
      },
    }
  }

  // An earlier test's restored AppState spy leaves the mocked listener returning
  // nothing; the Account screen needs a subscription to remove.
  beforeEach(() => {
    jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({ remove: jest.fn() })) as never)
  })
  afterEach(() => jest.restoreAllMocks())

  test('with no host links on the phone, signs out at once without asking', async () => {
    const alert = answering('Cancel')
    await render(account())
    await fireEvent.press(await screen.findByRole('button', { name: 'Sign out' }))
    expect(await signedOut()).toBeTruthy()
    expect(alert).not.toHaveBeenCalled()
    expect(await getSession()).toBeNull()
  })

  test('"Remove and sign out" forgets every host link and the session', async () => {
    await saveHostLink({ slug: 'aaaa', hostToken: TOKEN })
    await saveHostLink({ slug: 'bbbb', hostToken: 'k'.repeat(43) })
    answering('Remove and sign out')
    await render(account())
    await fireEvent.press(await screen.findByRole('button', { name: 'Sign out' }))
    expect(await signedOut()).toBeTruthy()
    expect(await getHostLinks()).toEqual([])
    expect(await getSession()).toBeNull()
    // No more than three buttons (Android drops the rest), and a short title.
    expect(asked[0].buttons).toEqual(['Cancel', 'Keep and sign out', 'Remove and sign out'])
    expect(asked[0].title.length).toBeLessThanOrEqual(40)
  })

  test('"Keep and sign out" signs out and keeps the host links', async () => {
    await saveHostLink({ slug: 'aaaa', hostToken: TOKEN })
    answering('Keep and sign out')
    await render(account())
    await fireEvent.press(await screen.findByRole('button', { name: 'Sign out' }))
    expect(await signedOut()).toBeTruthy()
    expect((await getHostLinks()).map((l) => l.slug)).toEqual(['aaaa'])
    expect(await getSession()).toBeNull()
  })

  test('Cancel stays signed in with the host links kept', async () => {
    await saveHostLink({ slug: 'aaaa', hostToken: TOKEN })
    answering('Cancel')
    await render(account())
    await fireEvent.press(await screen.findByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(asked).toHaveLength(1))
    expect(screen.getByText('Signed in as a@b.co')).toBeTruthy()
    expect(await getSession()).toBe(SESSION)
    expect(await getHostLinks()).toHaveLength(1)
  })

  test('the question says plainly when a party is not saved to the account', async () => {
    await saveHostLink({ slug: 'aaaa', hostToken: TOKEN })
    await saveHostLink({ slug: 'bbbb', hostToken: 'k'.repeat(43) })
    ownsAaaa()
    answering('Cancel')
    await render(account())
    expect(await screen.findByRole('button', { name: 'Save 1 held party to this account' })).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(asked).toHaveLength(1))
    expect(asked[0].message).toContain('This phone has the host links for 2 parties.')
    expect(asked[0].message).toContain("1 of them isn't saved to your account.")
    expect(asked[0].message).toContain("this phone may have the only copy of its host link")
  })

  test('when every party is saved to the account, the question says the host can sign in again', async () => {
    await saveHostLink({ slug: 'aaaa', hostToken: TOKEN })
    ownsAaaa()
    answering('Cancel')
    await render(account())
    expect(await screen.findByText('Signed in as a@b.co')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull())
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(asked).toHaveLength(1))
    expect(asked[0].message).toContain('This phone has the host link for 1 party.')
    expect(asked[0].message).toContain("It's saved to your account")
    expect(asked[0].message).not.toContain('only copy')
  })
})

// /me with no answer (offline, a server error): the account's parties are unknown, so
// the screens must not claim any held link is unsaved, or list nothing as "yours".
describe("when the account's parties couldn't be loaded", () => {
  const meDown = () => {
    mockRoutes['/me'] = { status: 500, body: { error: 'server', message: 'x' } }
  }
  beforeEach(() => {
    jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({ remove: jest.fn() })) as never)
  })
  afterEach(() => jest.restoreAllMocks())

  test('"Save N held parties" is hidden, since which are saved is unknown', async () => {
    await saveHostLink({ slug: 'aaaa', hostToken: TOKEN })
    meDown()
    await render(account())
    expect(await screen.findByText('Signed in')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull()
  })

  test('the sign-out question says it could not check, and still warns about the only copy', async () => {
    await saveHostLink({ slug: 'aaaa', hostToken: TOKEN })
    await saveHostLink({ slug: 'bbbb', hostToken: 'k'.repeat(43) })
    meDown()
    const asked: string[] = []
    jest.spyOn(Alert, 'alert').mockImplementation((_t, m) => void asked.push(String(m)))
    await render(account())
    await fireEvent.press(await screen.findByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(asked).toHaveLength(1))
    expect(asked[0]).toContain('This phone has the host links for 2 parties.')
    expect(asked[0]).toContain("This phone couldn't check which of them are saved to your account.")
    expect(asked[0]).toContain('may have the only copy of its host link')
    expect(asked[0]).not.toContain("aren't saved")
    expect(asked[0]).not.toContain('all saved')
  })

  test('deleting the account lists no upcoming parties and keeps the held links', async () => {
    await saveHostLink({ slug: 'aaaa', hostToken: TOKEN })
    meDown()
    mockRoutes['DELETE /me'] = { body: { ok: true, partiesDeleted: 1, appleManual: false } }
    await render(<SafeAreaProvider initialMetrics={metrics}><SessionProvider><DeleteAccount /></SessionProvider></SafeAreaProvider>)
    await fireEvent.changeText(await screen.findByLabelText('Type DELETE to confirm'), 'DELETE')
    expect(screen.queryByText('Upcoming parties')).toBeNull()
    await fireEvent.press(screen.getByRole('button', { name: 'Delete my account' }))
    expect(await screen.findByText('Your account and its parties are gone.')).toBeTruthy()
    // Which links belonged to the account is unknown, so none is removed unasked:
    // those rows still offer "Remove from this phone".
    expect((await getHostLinks()).map((l) => l.slug)).toEqual(['aaaa'])
    expect(await getSession()).toBeNull()
  })

  test('a failed read of the held links does not break the screen', async () => {
    await saveHostLink({ slug: 'aaaa', hostToken: TOKEN })
    const real = SecureStore.getItemAsync
    jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (key: string) => {
      if (key.startsWith('yp.host.')) throw new Error('keychain locked')
      return real(key)
    })
    await render(account())
    expect(await screen.findByText('Signed in as a@b.co')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull()
  })
})
