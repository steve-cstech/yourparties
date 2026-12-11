import { File, Paths } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'

// Everything secret the app holds lives in the Keychain / Keystore, never in
// AsyncStorage: the session (a Bearer token for the account), the verifier of an
// emailed sign-in in progress, and the host links captured on this device.
//
// Host links are stored one per key, with a separate list of slugs, because a
// single growing value would pass the size Android's store handles well.

const SESSION = 'yp.session'
const PENDING_VERIFIER = 'yp.signin.verifier'
const HOST_SLUGS = 'yp.hostLinks'
const NOTIFICATIONS_OFF = 'yp.notifications.off'
const SIGNOUT_PENDING = 'yp.signout.pending'
const hostKey = (slug: string) => `yp.host.${slug}`

// Slugs are lowercase base32 (src/lib/tokens.ts), so they are safe in a key name.
export const SLUG_RE = /^[a-z2-7]{1,40}$/

export interface HeldHostLink {
  slug: string
  hostToken: string
}

export const getSession = () => SecureStore.getItemAsync(SESSION)
export const setSession = (session: string) => SecureStore.setItemAsync(SESSION, session)
export const clearSession = () => SecureStore.deleteItemAsync(SESSION)

// The host turned notifications off on this phone. Kept here because the server
// forgets the phone when its sign-in ends, and the next sign-in registers it again.
// '1' once the server has switched this phone off; 'pending' until it has (the
// switch was turned off with no signal), so push.ts can tell it later. Off either way.
const notificationsOff = () => SecureStore.getItemAsync(NOTIFICATIONS_OFF)
export const getNotificationsOff = async () => {
  const value = await notificationsOff()
  return value === '1' || value === 'pending'
}
export const getNotificationsOffPending = async () => (await notificationsOff()) === 'pending'
export const setNotificationsOff = (off: boolean, confirmed = true) =>
  off
    ? SecureStore.setItemAsync(NOTIFICATIONS_OFF, confirmed ? '1' : 'pending')
    : SecureStore.deleteItemAsync(NOTIFICATIONS_OFF)

// Sessions signed out on this phone that the server hasn't ended yet (no signal at
// the time): session.tsx tells the server on a later refresh. At most the newest few.
const MAX_PENDING_SIGNOUTS = 5
const SESSION_RE = /^[A-Za-z0-9_-]{43}$/

export async function getPendingSignOuts(): Promise<string[]> {
  const raw = await SecureStore.getItemAsync(SIGNOUT_PENDING)
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string' && SESSION_RE.test(s)) : []
  } catch {
    return []
  }
}

const writePendingSignOuts = (sessions: string[]) =>
  sessions.length
    ? SecureStore.setItemAsync(SIGNOUT_PENDING, JSON.stringify(sessions.slice(-MAX_PENDING_SIGNOUTS)))
    : SecureStore.deleteItemAsync(SIGNOUT_PENDING)

export const addPendingSignOut = (session: string) =>
  serialWrite(async () => {
    if (!SESSION_RE.test(session)) return
    const sessions = (await getPendingSignOuts()).filter((s) => s !== session)
    await writePendingSignOuts([...sessions, session])
  })

export const removePendingSignOut = (session: string) =>
  serialWrite(async () => {
    const sessions = await getPendingSignOuts()
    if (sessions.includes(session)) await writePendingSignOuts(sessions.filter((s) => s !== session))
  })

// The email flow's verifier has to survive the trip to the mail app and back,
// which may restart the app, so it's stored rather than kept in memory.
export const getPendingVerifier = () => SecureStore.getItemAsync(PENDING_VERIFIER)
export const setPendingVerifier = (verifier: string) => SecureStore.setItemAsync(PENDING_VERIFIER, verifier)
export const clearPendingVerifier = () => SecureStore.deleteItemAsync(PENDING_VERIFIER)

async function heldSlugs(): Promise<string[]> {
  const raw = await SecureStore.getItemAsync(HOST_SLUGS)
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string' && SLUG_RE.test(s)) : []
  } catch {
    return []
  }
}

export async function getHostLinks(): Promise<HeldHostLink[]> {
  const slugs = await heldSlugs()
  const tokens = await Promise.all(slugs.map((slug) => SecureStore.getItemAsync(hostKey(slug))))
  return slugs.flatMap((slug, i) => {
    const hostToken = tokens[i]
    return hostToken ? [{ slug, hostToken }] : []
  })
}

// One party's held link, if this phone has it: a single read, not the whole list.
export async function getHostLink(slug: string): Promise<HeldHostLink | null> {
  if (!SLUG_RE.test(slug)) return null
  const hostToken = await SecureStore.getItemAsync(hostKey(slug))
  return hostToken ? { slug, hostToken } : null
}

// Screens that list the held links hear about a save or a removal straight away,
// even while another screen is on top: a link opened with the app closed is saved
// while My parties sits unseen underneath it.
const hostLinkListeners = new Set<() => void>()
export function onHostLinksChanged(listener: () => void): () => void {
  hostLinkListeners.add(listener)
  return () => {
    hostLinkListeners.delete(listener)
  }
}
// A listener's failure is its own: it must never make a save that worked report failure.
const hostLinksChanged = () =>
  hostLinkListeners.forEach((l) => {
    try {
      l()
    } catch {
      // ignored on purpose
    }
  })

// Saves and removals each read the slug list, change it and write it back, so two
// at once (two links opened in quick succession) would lose one. They queue up and
// run one at a time (the pending sign-out list above uses the same queue); a failed
// one doesn't hold up the next.
let writeQueue: Promise<void> = Promise.resolve()
function serialWrite(fn: () => Promise<void>): Promise<void> {
  const run = writeQueue.then(fn)
  writeQueue = run.catch(() => {})
  return run
}

export async function saveHostLink({ slug, hostToken }: HeldHostLink): Promise<void> {
  if (!SLUG_RE.test(slug)) throw new Error('Not a party link')
  return serialWrite(async () => {
    try {
      await SecureStore.setItemAsync(hostKey(slug), hostToken)
      const slugs = await heldSlugs()
      if (!slugs.includes(slug)) await SecureStore.setItemAsync(HOST_SLUGS, JSON.stringify([...slugs, slug]))
    } finally {
      // Even part-way: whatever did reach the store is what a re-read should show.
      hostLinksChanged()
    }
  })
}

export async function removeHostLink(slug: string): Promise<void> {
  if (!SLUG_RE.test(slug)) return
  return serialWrite(async () => {
    try {
      await SecureStore.deleteItemAsync(hostKey(slug))
      await SecureStore.setItemAsync(HOST_SLUGS, JSON.stringify((await heldSlugs()).filter((s) => s !== slug)))
    } finally {
      hostLinksChanged()
    }
  })
}

// The iOS Keychain outlives the app: delete it and reinstall, and the old sign-in
// and held host links would still be here (a phone passed on to someone else).
// A marker file in the app's documents folder, which IS removed with the app on
// both platforms, says this install has started before; without it, everything
// above is wiped once. The marker is written before the wipe, so a phone that
// can't write it keeps its data rather than being signed out on every launch.
// Run once, before anything reads this store (app/_layout.tsx).
const INSTALL_MARKER = 'yp-installed'
let freshInstallCheck: Promise<void> | null = null

export function ensureFreshInstall(): Promise<void> {
  freshInstallCheck ??= (async () => {
    try {
      const marker = new File(Paths.document, INSTALL_MARKER)
      if (marker.exists) return
      marker.create()
      await marker.write('1')
    } catch {
      return
    }
    const slugs = await heldSlugs()
    await Promise.all(
      [SESSION, PENDING_VERIFIER, NOTIFICATIONS_OFF, SIGNOUT_PENDING, HOST_SLUGS, ...slugs.map(hostKey)].map((key) =>
        SecureStore.deleteItemAsync(key).catch(() => {}),
      ),
    )
  })()
  return freshInstallCheck
}

// Tests only: forget that the check ran.
export const resetFreshInstallCheck = () => {
  freshInstallCheck = null
}
