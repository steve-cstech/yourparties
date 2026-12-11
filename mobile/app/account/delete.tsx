import { router } from 'expo-router'
import { useState } from 'react'
import { Text } from 'react-native'
import { api, ApiError, isSessionExpired, SOMETHING_WRONG } from '../../src/api'
import { getSession, removeHostLink } from '../../src/secure'
import { useSession } from '../../src/session'
import { colors, type } from '../../src/theme'
import { Button, Card, ErrorText, Field, goHome, Screen } from '../../src/ui'

export default function DeleteAccount() {
  const { state, expire } = useSession()
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reauth, setReauth] = useState(false)
  const [done, setDone] = useState<{ appleManual: boolean } | null>(null)

  if (done) {
    return (
      <Screen title="Account deleted">
        <Text style={{ color: colors.ink, fontSize: type.body }}>Your account and its parties are gone.</Text>
        {done.appleManual ? (
          <Text style={{ color: colors.muted, fontSize: type.body }}>
            You can also remove YourParties under Apple ID settings.
          </Text>
        ) : null}
        <Button title="Done" onPress={goHome} />
      </Screen>
    )
  }

  const now = Date.now()
  const upcoming =
    state.status === 'signedIn' && state.parties
      ? state.parties.filter((p) => p.starts_at && Date.parse(p.starts_at) > now)
      : []

  async function run() {
    const session = await getSession()
    if (!session) return
    setBusy(true)
    setError(null)
    setReauth(false)
    try {
      const res = await api.deleteAccount(session)
      // The server has already erased everything: forget the session locally, no
      // network, and the host links this phone held for the parties that went with it.
      // With the account's parties unknown (/me couldn't be reached) none is removed:
      // those rows still offer "Remove from this phone".
      const owned = (state.status === 'signedIn' ? state.parties : null) ?? []
      for (const p of owned) await removeHostLink(p.guest_slug)
      await expire(session)
      setDone({ appleManual: res.appleManual })
    } catch (err) {
      // An expired session has already been signed out by the api.
      if (isSessionExpired(err)) return
      if (err instanceof ApiError && err.status === 403 && err.code === 'reauth') setReauth(true)
      else setError(err instanceof ApiError ? err.message : SOMETHING_WRONG)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen title="Delete account" back scroll>
      <Text style={{ color: colors.ink, fontSize: type.body }}>
        This deletes your account and every party you own. It cannot be undone.
      </Text>
      {upcoming.length > 0 ? (
        <Card title="Upcoming parties">
          {upcoming.map((p) => (
            <Text key={p.guest_slug} style={{ color: colors.ink, fontSize: type.body }}>
              {p.title}: {p.going_count} going
            </Text>
          ))}
        </Card>
      ) : null}
      <Field label="Type DELETE to confirm" value={confirm} onChangeText={setConfirm} autoCapitalize="characters" autoCorrect={false} />
      {reauth ? (
        <>
          <ErrorText>Sign in again, then delete within 10 minutes.</ErrorText>
          <Button title="Sign in" variant="secondary" onPress={() => router.push('/signin')} />
        </>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button title="Delete my account" variant="danger" disabled={confirm !== 'DELETE'} busy={busy} onPress={run} />
    </Screen>
  )
}
