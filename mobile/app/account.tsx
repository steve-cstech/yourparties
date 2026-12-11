import Constants from 'expo-constants'
import { router } from 'expo-router'
import * as Updates from 'expo-updates'
import { useCallback, useRef, useState } from 'react'
import { Alert, AppState, Linking, Text } from 'react-native'
import { api, ApiError, describeError, isSessionExpired } from '../src/api'
import { SITE_URL } from '../src/config'
import { openOnWeb } from '../src/links'
import { haptic } from '../src/haptics'
import { currentNotifications, setNotifications, TOKEN_UNREACHABLE, type NotificationsState } from '../src/push'
import { getHostLinks, getSession, removeHostLink } from '../src/secure'
import { useSession } from '../src/session'
import { colors, type } from '../src/theme'
import { Button, Card, ErrorText, Screen, Toggle } from '../src/ui'
import { useEffect } from 'react'
import type { HeldHostLink } from '../src/secure'
import { versionLabel } from '../src/version'

// The sign-out question's message: what the held links can still do after signing
// out, and, when some aren't saved to the account, that removing one may lose it.
// `unsaved` is null when the account's parties couldn't be loaded: which links are
// saved is then unknown, so the warning about the only copy stays, without saying
// whether any of them is unsaved.
function signOutMessage(held: number, unsaved: number | null): string {
  const one = held === 1
  const what = one
    ? 'This phone has the host link for 1 party. Signing out leaves it here, so anyone using this phone can still manage that party.'
    : `This phone has the host links for ${held} parties. Signing out leaves them here, so anyone using this phone can still manage those parties.`
  if (unsaved === null) {
    return `${what}\n\nThis phone couldn't check which of them are saved to your account. For a party that isn't saved, this phone may have the only copy of its host link: remove it, and you can't manage that party any more unless you have the link somewhere else.`
  }
  if (unsaved === 0) {
    return `${what}\n\n${one ? "It's saved to your account" : "They're all saved to your account"}, so you can sign in again to manage ${one ? 'it' : 'them'}.`
  }
  const which =
    unsaved === held
      ? one
        ? "It isn't saved to your account."
        : "They aren't saved to your account."
      : unsaved === 1
        ? "1 of them isn't saved to your account."
        : `${unsaved} of them aren't saved to your account.`
  return `${what}\n\n${which} For a party that isn't saved, this phone may have the only copy of its host link: remove it, and you can't manage that party any more unless you have the link somewhere else.`
}

export default function Account() {
  const { state, signOut, refresh } = useSession()
  const [held, setHeld] = useState<HeldHostLink[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // This phone's notifications: null while unknown; 'denied' after the OS refused.
  const [notif, setNotif] = useState<NotificationsState | null>(null)
  const [notifBusy, setNotifBusy] = useState(false)

  useEffect(() => {
    getHostLinks().then(setHeld).catch(() => {})
  }, [])

  // Bumped whenever a toggle starts or the screen goes away: a check that began
  // earlier must not overwrite what the host just did (or set state after unmount).
  const epoch = useRef(0)
  const toggling = useRef(false)
  const [checkFailed, setCheckFailed] = useState(false)

  const signedIn = state.status === 'signedIn'
  const check = useCallback(async () => {
    // A toggle owns the state while it runs.
    if (toggling.current) return
    const mine = epoch.current
    try {
      const s = await getSession()
      if (!s) {
        setCheckFailed(false)
        return
      }
      const now = await currentNotifications(s)
      if (epoch.current !== mine || toggling.current) return
      setCheckFailed(false)
      setNotif(now)
    } catch {
      if (epoch.current !== mine || toggling.current) return
      setNotif(null)
      setCheckFailed(true)
    }
  }, [])

  useEffect(() => {
    if (!signedIn) return
    void check()
    // Back from Settings: the permission may have changed.
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void check()
    })
    return () => {
      sub.remove()
      epoch.current++
    }
  }, [signedIn, check])

  async function toggleNotifications(on: boolean) {
    // Synchronous, before any await: a second tap in the same tick is ignored.
    if (toggling.current) return
    toggling.current = true
    epoch.current++
    setNotifBusy(true)
    try {
      const session = await getSession()
      if (!session) return
      setError(null)
      setNotif(await setNotifications(session, on))
      setCheckFailed(false)
    } catch (err) {
      setError(err instanceof Error && err.message === TOKEN_UNREACHABLE ? TOKEN_UNREACHABLE : describeError(err))
    } finally {
      toggling.current = false
      epoch.current++
      setNotifBusy(false)
    }
  }

  if (state.status !== 'signedIn') {
    return (
      <Screen title="Account" back>
        <Text style={{ color: colors.muted, fontSize: type.body }}>You're not signed in.</Text>
        <Button title="Sign in" onPress={() => router.replace('/signin')} />
        <VersionLine />
      </Screen>
    )
  }

  // null parties: /me couldn't be reached, so which held links are saved is unknown.
  const owned = state.parties ? new Set(state.parties.map((p) => p.guest_slug)) : null
  const unsaved = owned ? held.filter((h) => !owned.has(h.slug)) : []

  async function saveHeld() {
    const session = await getSession()
    if (!session) return
    setBusy(true)
    setError(null)
    setMessage(null)
    let saved = 0
    let other = 0
    let failed = 0
    for (const link of unsaved) {
      try {
        await api.attach(session, link)
        saved++
      } catch (err) {
        // The api has already signed the expired session out.
        if (isSessionExpired(err)) {
          setBusy(false)
          return
        }
        if (err instanceof ApiError && err.status === 409 && err.code === 'already_owned') other++
        else failed++
      }
    }
    await refresh()
    const parts: string[] = []
    if (saved) parts.push(`Saved ${saved}.`)
    if (other) parts.push(`${other} belong to another account.`)
    if (failed) parts.push(`${failed} couldn't be saved.`)
    setMessage(parts.join(' '))
    setBusy(false)
  }

  // A held host link works without the account, so signing out alone leaves this
  // phone able to manage those parties. When it holds any, ask whether to remove
  // them too; never remove them unasked, since for a party not saved to the account
  // this phone may hold its only copy. With none, sign out as before.
  async function confirmSignOut() {
    const links = await getHostLinks().catch(() => [])
    if (links.length === 0) return signOut()
    haptic.warning()
    Alert.alert(
      'Remove host links from this phone?',
      signOutMessage(links.length, owned ? links.filter((l) => !owned.has(l.slug)).length : null),
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Keep and sign out', onPress: () => void signOut() },
        { text: 'Remove and sign out', style: 'destructive', onPress: () => void removeAndSignOut(links) },
      ],
      { cancelable: true },
    )
  }

  async function removeAndSignOut(links: HeldHostLink[]) {
    setError(null)
    try {
      // One at a time: each removal rewrites the list of held slugs.
      for (const link of links) await removeHostLink(link.slug)
    } catch {
      setError("Couldn't remove the host links from this phone. Try again.")
      setHeld(await getHostLinks().catch(() => held))
      return
    }
    await signOut()
  }

  return (
    <Screen title="Account" back scroll>
      <Card>
        <Text style={{ color: colors.ink, fontSize: type.body }}>
          {state.email ? `Signed in as ${state.email}` : 'Signed in'}
        </Text>
      </Card>
      <Card title="Notifications">
        {notif === 'unavailable' ? (
          <Text style={{ color: colors.muted, fontSize: type.body }}>
            Notifications aren't available in this version of the app.
          </Text>
        ) : (
          <>
            <Toggle
              label="Notifications"
              value={notif === 'on'}
              disabled={notif === null || notifBusy || checkFailed}
              onValueChange={(on) => void toggleNotifications(on)}
            />
            <Text style={{ color: colors.muted, fontSize: type.small }}>
              Get told when guests reply to the parties saved to this account.
            </Text>
            {checkFailed ? (
              <>
                <ErrorText>Couldn't check notifications. Try again.</ErrorText>
                <Button title="Try again" variant="secondary" onPress={() => void check()} />
              </>
            ) : null}
            {notif === 'denied' ? (
              <>
                <Text style={{ color: colors.ink, fontSize: type.body }}>
                  Notifications are off for YourParties. Turn them on in Settings.
                </Text>
                <Button title="Open Settings" variant="secondary" onPress={() => void Linking.openSettings()} />
              </>
            ) : null}
          </>
        )}
      </Card>
      {unsaved.length > 0 ? (
        <Card>
          <Button
            title={`Save ${unsaved.length} held ${unsaved.length === 1 ? 'party' : 'parties'} to this account`}
            onPress={saveHeld}
            busy={busy}
          />
        </Card>
      ) : null}
      {message ? <Text style={{ color: colors.ink, fontSize: type.body }}>{message}</Text> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button title="Sign out" variant="secondary" onPress={() => void confirmSignOut()} />
      <Button title="Delete account…" variant="secondary" onPress={() => router.push('/account/delete')} />
      <Button
        title="Email support"
        variant="secondary"
        // A mailto: is not an app-claimed URL, so this is the one allowed Linking.openURL.
        onPress={() => Linking.openURL('mailto:support@yourparties.com')}
      />
      <Button title="Privacy policy" variant="secondary" onPress={() => void openOnWeb(`${SITE_URL}/privacy`)} />
      <Button title="Terms" variant="secondary" onPress={() => void openOnWeb(`${SITE_URL}/terms`)} />
      <VersionLine />
    </Screen>
  )
}

function VersionLine() {
  return (
    <Text style={{ color: colors.muted, fontSize: type.small }}>
      {versionLabel(Constants.expoConfig?.version, Updates.updateId, Updates.isEmbeddedLaunch)}
    </Text>
  )
}
