import { renderHook } from '@testing-library/react-native'

jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())
// expo-notifications and expo-constants stand in for the OS: what permission the
// user gave, the token Expo hands out, and the EAS project id in app.json.
const mockPerm = { granted: false, canAskAgain: true }
let mockProjectId: string | undefined = 'proj-1'
let mockResponse: unknown = null
const mockRequest = jest.fn(async () => {
  mockPerm.granted = mockGrantOnAsk
  return { ...mockPerm }
})
let mockGrantOnAsk = true
let mockTokenFails = false
const mockCleared = jest.fn()
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ ...mockPerm })),
  requestPermissionsAsync: (...a: unknown[]) => mockRequest(...(a as [])),
  getExpoPushTokenAsync: jest.fn(async () => {
    if (mockTokenFails) throw new Error('offline')
    return { type: 'expo', data: 'ExponentPushToken[abc]' }
  }),
  useLastNotificationResponse: () => mockResponse,
  clearLastNotificationResponse: () => mockCleared(),
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
}))
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return { extra: mockProjectId ? { eas: { projectId: mockProjectId } } : {} }
    },
  },
}))
jest.mock('../src/api', () => ({
  ...jest.requireActual('../src/api'),
  api: {
    registerDevice: jest.fn(async () => ({ enabled: true })),
    setDeviceEnabled: jest.fn(async (_s: string, b: { enabled: boolean }) => ({ enabled: b.enabled })),
  },
}))
const mockPush = jest.fn()
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a) } }))

import { partyFromNotification, pushToken, setNotifications, syncDevice, useNotificationTaps } from '../src/push'
import { api } from '../src/api'
import * as SecureStore from 'expo-secure-store'
import { currentNotifications } from '../src/push'

const mockApi = api as unknown as { registerDevice: jest.Mock; setDeviceEnabled: jest.Mock }

const SESSION = 's'.repeat(43)

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
const DEFAULT = 'expo.modules.notifications.actions.DEFAULT'
const tap = (slug: string, actionIdentifier = DEFAULT) => ({ actionIdentifier, notification: { request: { content: { data: { slug } } } } })

beforeEach(() => {
  store.clear()
  mockTokenFails = false
  mockPerm.granted = false
  mockPerm.canAskAgain = true
  mockGrantOnAsk = true
  mockProjectId = 'proj-1'
  mockResponse = null
  jest.clearAllMocks()
})

test('partyFromNotification accepts only a well-formed slug', () => {
  expect(partyFromNotification({ slug: 'abcdefghij' })).toBe('abcdefghij')
  for (const bad of [{ slug: '../x' }, { slug: 'ABC' }, {}, null, 'str', { slug: 7 }]) expect(partyFromNotification(bad)).toBeNull()
})

test('pushToken never asks unless told to', async () => {
  expect(await pushToken({ ask: false })).toBeNull()
  expect(mockRequest).not.toHaveBeenCalled()
  expect(await pushToken({ ask: true })).toBe('ExponentPushToken[abc]')
  expect(mockRequest).toHaveBeenCalledTimes(1)
})

test('without an EAS project there is no token and notifications are unavailable', async () => {
  mockProjectId = undefined
  mockPerm.granted = true
  expect(await pushToken({ ask: true })).toBeNull()
  expect(await setNotifications(SESSION, true)).toBe('unavailable')
  expect(mockApi.registerDevice).not.toHaveBeenCalled()
})

test('turning on: denied registers nothing; granted registers and switches on', async () => {
  mockGrantOnAsk = false
  expect(await setNotifications(SESSION, true)).toBe('denied')
  expect(mockApi.registerDevice).not.toHaveBeenCalled()
  mockGrantOnAsk = true
  expect(await setNotifications(SESSION, true)).toBe('on')
  expect(mockApi.registerDevice).toHaveBeenCalledWith(SESSION, { expo_push_token: 'ExponentPushToken[abc]', platform: 'ios' })
  expect(mockApi.setDeviceEnabled).toHaveBeenCalledWith(SESSION, { expo_push_token: 'ExponentPushToken[abc]', enabled: true })
})

test('turning off switches the device off and never asks for permission', async () => {
  mockPerm.granted = true
  expect(await setNotifications(SESSION, false)).toBe('off')
  expect(mockApi.setDeviceEnabled).toHaveBeenCalledWith(SESSION, { expo_push_token: 'ExponentPushToken[abc]', enabled: false })
  expect(mockRequest).not.toHaveBeenCalled()
})

test('syncDevice registers quietly only when permission is already given', async () => {
  expect(await syncDevice(SESSION)).toBeNull()
  expect(mockRequest).not.toHaveBeenCalled()
  mockPerm.granted = true
  expect(await syncDevice(SESSION)).toEqual({ enabled: true })
  mockApi.registerDevice.mockRejectedValueOnce(new Error('offline'))
  expect(await syncDevice(SESSION)).toBeNull()
})

test('tapping a notification opens its party; a malformed one is ignored', async () => {
  mockResponse = tap('abcdefghij')
  await renderHook(() => useNotificationTaps())
  expect(mockPush).toHaveBeenCalledWith('/party/abcdefghij')
  mockPush.mockClear()
  mockResponse = tap('../../etc')
  await renderHook(() => useNotificationTaps())
  expect(mockPush).not.toHaveBeenCalled()
})

// The server forgets a phone when its sign-in ends, so the next sign-in registers it
// again; the host's "off" must survive that, kept on the phone.
test('turning notifications off stays off across a new sign-in', async () => {
  mockPerm.granted = true
  expect(await setNotifications(SESSION, false)).toBe('off')
  mockApi.registerDevice.mockClear()
  expect(await syncDevice('n'.repeat(43))).toBeNull()
  expect(mockApi.registerDevice).not.toHaveBeenCalled()
  expect(await currentNotifications('n'.repeat(43))).toBe('off')
  // Turning it back on clears the choice; the next sign-in registers again.
  expect(await setNotifications(SESSION, true)).toBe('on')
  mockApi.registerDevice.mockClear()
  expect(await syncDevice('m'.repeat(43))).toEqual({ enabled: true })
  expect(mockApi.registerDevice).toHaveBeenCalled()
})

test('a token that cannot be fetched on "turn on" is an error to retry, not "unavailable"', async () => {
  mockPerm.granted = true
  mockTokenFails = true
  await expect(setNotifications(SESSION, true)).rejects.toThrow("Couldn't reach the notification service. Try again.")
  expect(mockApi.registerDevice).not.toHaveBeenCalled()
})

test('a tap is acted on once, and only the plain tap (not another action)', async () => {
  mockResponse = tap('abcdefghij')
  await renderHook(() => useNotificationTaps())
  expect(mockCleared).toHaveBeenCalledTimes(1)
  mockPush.mockClear()
  mockResponse = tap('abcdefghij', 'expo.modules.notifications.actions.DISMISS')
  await renderHook(() => useNotificationTaps())
  expect(mockPush).not.toHaveBeenCalled()
})

test('currentNotifications: refused for good is denied; refused but askable is off; neither registers', async () => {
  mockPerm.granted = false
  mockPerm.canAskAgain = false
  expect(await currentNotifications(SESSION)).toBe('denied')
  mockPerm.canAskAgain = true
  expect(await currentNotifications(SESSION)).toBe('off')
  expect(mockApi.registerDevice).not.toHaveBeenCalled()
  expect(mockRequest).not.toHaveBeenCalled()
})

test('currentNotifications throws when it cannot register, where syncDevice stays silent', async () => {
  mockPerm.granted = true
  mockApi.registerDevice.mockRejectedValueOnce(new Error('offline'))
  await expect(currentNotifications(SESSION)).rejects.toThrow()
  mockTokenFails = true
  await expect(currentNotifications(SESSION)).rejects.toThrow("Couldn't reach the notification service. Try again.")
  expect(await syncDevice(SESSION)).toBeNull()
})

// Turning off with a bad signal: the phone stays off at once, remembers the server
// hasn't heard yet, and tells it on the next sync or Account check.
describe('an unconfirmed switch-off is retried', () => {
  const OFF = 'yp.notifications.off'
  const offline = () => Object.assign(new Error('offline'), { status: 0 })

  test('PATCH fails: the flag is pending, and the next syncDevice retries it', async () => {
    mockPerm.granted = true
    mockApi.setDeviceEnabled.mockRejectedValueOnce(offline())
    await expect(setNotifications(SESSION, false)).rejects.toThrow('offline')
    expect(store.get(OFF)).toBe('pending')
    mockApi.setDeviceEnabled.mockClear()
    mockApi.registerDevice.mockClear()
    expect(await syncDevice(SESSION)).toBeNull()
    expect(mockApi.setDeviceEnabled).toHaveBeenCalledWith(SESSION, { expo_push_token: 'ExponentPushToken[abc]', enabled: false })
    expect(mockApi.registerDevice).not.toHaveBeenCalled()
    expect(store.get(OFF)).toBe('1')
  })

  test('a retry that fails again stays pending without throwing; currentNotifications retries too', async () => {
    mockPerm.granted = true
    store.set(OFF, 'pending')
    mockApi.setDeviceEnabled.mockRejectedValueOnce(offline())
    expect(await syncDevice(SESSION)).toBeNull()
    expect(store.get(OFF)).toBe('pending')
    expect(await currentNotifications(SESSION)).toBe('off')
    expect(mockApi.setDeviceEnabled).toHaveBeenCalledTimes(2)
    expect(store.get(OFF)).toBe('1')
  })

  test('the server agreeing marks it confirmed', async () => {
    mockPerm.granted = true
    expect(await setNotifications(SESSION, false)).toBe('off')
    expect(store.get(OFF)).toBe('1')
    // Confirmed: no further PATCH on a later sync.
    mockApi.setDeviceEnabled.mockClear()
    await syncDevice(SESSION)
    expect(mockApi.setDeviceEnabled).not.toHaveBeenCalled()
  })

  test('a 404 (never registered) is already off: confirmed', async () => {
    const { ApiError } = jest.requireActual('../src/api')
    mockPerm.granted = true
    mockApi.setDeviceEnabled.mockRejectedValueOnce(new ApiError(404, 'not_found', 'x'))
    expect(await setNotifications(SESSION, false)).toBe('off')
    expect(store.get(OFF)).toBe('1')
    store.set(OFF, 'pending')
    mockApi.setDeviceEnabled.mockRejectedValueOnce(new ApiError(404, 'not_found', 'x'))
    await syncDevice(SESSION)
    expect(store.get(OFF)).toBe('1')
  })

  test('with no token to send yet, it stays pending (and off)', async () => {
    mockPerm.granted = true
    mockTokenFails = true
    expect(await setNotifications(SESSION, false)).toBe('off')
    expect(store.get(OFF)).toBe('pending')
    expect(await currentNotifications(SESSION)).toBe('off')
    expect(store.get(OFF)).toBe('pending')
    mockTokenFails = false
    await syncDevice(SESSION)
    expect(store.get(OFF)).toBe('1')
  })

  test('turned back on while a retry was pending: the retry does not switch it off again', async () => {
    mockPerm.granted = true
    store.set(OFF, 'pending')
    expect(await setNotifications(SESSION, true)).toBe('on')
    expect(store.has(OFF)).toBe(false)
    mockApi.setDeviceEnabled.mockClear()
    await syncDevice(SESSION)
    expect(mockApi.setDeviceEnabled).not.toHaveBeenCalled()
  })
})
