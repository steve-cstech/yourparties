import Constants from 'expo-constants'
import * as Notifications from 'expo-notifications'
import { router } from 'expo-router'
import { useEffect } from 'react'
import { Platform } from 'react-native'
import type { AppDevice } from '../../src/lib/app-api-types'
import { api, ApiError } from './api'
import { getNotificationsOff, getNotificationsOffPending, setNotificationsOff, SLUG_RE } from './secure'

// Notifications when guests reply (Milestone 4b). Only a signed-in owner's phone is
// registered: the server ties the registration to this sign-in, so signing out
// stops it. Permission is only ever asked for when the host turns notifications on
// in Account, never on launch. Turning them off is remembered on the phone, so a
// later sign-in (which registers the phone again) doesn't switch them back on.
// A switch-off the server hasn't confirmed (no signal) is kept as pending and sent
// again on the next sync or Account check, so alerts can't keep coming unnoticed.

export const TOKEN_UNREACHABLE = "Couldn't reach the notification service. Try again."


const projectId = (): string | undefined =>
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId

const platform = (): 'ios' | 'android' => (Platform.OS === 'android' ? 'android' : 'ios')

/** The party slug a notification points at, or null when it isn't a well-formed one. */
export function partyFromNotification(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null
  const slug = (data as { slug?: unknown }).slug
  return typeof slug === 'string' && SLUG_RE.test(slug) ? slug : null
}

/**
 * This phone's Expo push token. Asks for permission only when `ask` is set. Null
 * without an EAS project or permission; throws TOKEN_UNREACHABLE when permission is
 * given but Expo can't be reached (offline, or a simulator).
 */
export async function pushToken(opts: { ask: boolean }): Promise<string | null> {
  const id = projectId()
  if (!id) return null
  let perm = await Notifications.getPermissionsAsync()
  if (!perm.granted && opts.ask && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync()
  if (!perm.granted) return null
  try {
    return (await Notifications.getExpoPushTokenAsync({ projectId: id })).data
  } catch {
    throw new Error(TOKEN_UNREACHABLE)
  }
}

/**
 * The shared quiet step: permission already given -> token -> register. Never asks.
 * Null when there is no permission or token to register; throws on a failure.
 */
async function registerQuietly(session: string): Promise<AppDevice | null> {
  const token = await pushToken({ ask: false })
  if (!token) return null
  return api.registerDevice(session, { expo_push_token: token, platform: platform() })
}

/**
 * Register (or refresh) this phone for the signed-in session, without ever asking for
 * permission. Run after every sign-in: the server ties the registration to the
 * session, so a new sign-in must register again. Best effort: null on any failure.
 */
export async function syncDevice(session: string): Promise<AppDevice | null> {
  try {
    await confirmOffQuietly(session)
    if (await getNotificationsOff()) return null
    return await registerQuietly(session)
  } catch {
    return null
  }
}

export type NotificationsState = 'on' | 'off' | 'denied' | 'unavailable'

/** The Account switch. API errors are thrown for the screen to show. */
export async function setNotifications(session: string, on: boolean): Promise<NotificationsState> {
  if (!projectId()) return 'unavailable'
  if (on) {
    const token = await pushToken({ ask: true })
    if (!token) return 'denied'
    await api.registerDevice(session, { expo_push_token: token, platform: platform() })
    await api.setDeviceEnabled(session, { expo_push_token: token, enabled: true })
    await setNotificationsOff(false)
    return 'on'
  }
  // Remembered first, as not yet confirmed: whatever the server says, this phone
  // stays off, and an unconfirmed off is sent again later (confirmOffQuietly).
  await setNotificationsOff(true, false)
  const token = await pushToken({ ask: false }).catch(() => null)
  if (!token) return 'off'
  await switchOffOnServer(session, token)
  await setNotificationsOff(true, true)
  return 'off'
}

// The server switches this phone off. A 404 (never registered) is already off.
async function switchOffOnServer(session: string, token: string): Promise<void> {
  try {
    await api.setDeviceEnabled(session, { expo_push_token: token, enabled: false })
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) throw err
  }
}

/**
 * Sends a switch-off the server hasn't confirmed yet. Never asks for permission and
 * never throws: anything short of the server's answer leaves it pending for next time.
 */
async function confirmOffQuietly(session: string): Promise<void> {
  try {
    if (!(await getNotificationsOffPending())) return
    const token = await pushToken({ ask: false })
    if (!token) return
    await switchOffOnServer(session, token)
    // Only if still pending: the host may have switched them back on meanwhile.
    if (await getNotificationsOffPending()) await setNotificationsOff(true, true)
  } catch {
    // Still pending; tried again on the next sync or Account check.
  }
}

/**
 * Where the switch stands for this phone and session, registering quietly if allowed.
 * Throws when it can't tell (Expo or the server unreachable) so the screen can say so.
 */
export async function currentNotifications(session: string): Promise<NotificationsState> {
  if (!projectId()) return 'unavailable'
  await confirmOffQuietly(session)
  if (await getNotificationsOff()) return 'off'
  const perm = await Notifications.getPermissionsAsync()
  if (!perm.granted) return perm.canAskAgain ? 'off' : 'denied'
  const device = await registerQuietly(session)
  return device?.enabled ? 'on' : 'off'
}

/**
 * Opens the party a tapped notification is about. Mounted once, in the root layout.
 * The response is cleared once acted on: Android keeps the last one across a
 * relaunch, which would otherwise reopen the party every time the app starts.
 */
export function useNotificationTaps() {
  const response = Notifications.useLastNotificationResponse()
  useEffect(() => {
    if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return
    Notifications.clearLastNotificationResponse()
    const slug = partyFromNotification(response.notification.request.content.data)
    if (slug) router.push(`/party/${slug}`)
  }, [response])
}
