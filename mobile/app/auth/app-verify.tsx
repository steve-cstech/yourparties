import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { ApiError } from '../../src/api'
import { confirmEmailLink } from '../../src/auth'
import { useSession } from '../../src/session'
import { goHome } from '../../src/ui'
import { colors, radius, space, type } from '../../src/theme'
import { Tappable } from '../../src/tappable'

// The emailed sign-in link: https://www.yourparties.com/auth/app-verify?token=…, a
// verified universal link / App Link. Redeemed once, with this phone's stored
// verifier, so a link requested from another phone (or by someone else) fails here.
export default function AppVerify() {
  const { token } = useLocalSearchParams<{ token?: string }>()
  const { signedIn } = useSession()
  const [error, setError] = useState<string | null>(null)
  // The token already handled, so StrictMode's double effect run can't redeem it
  // twice while a newer link on a mounted screen still runs. null (never a token
  // value, unlike undefined) so a link with no token runs once and shows its error.
  const started = useRef<string | undefined | null>(null)

  useEffect(() => {
    if (started.current === token) return
    started.current = token
    setError(null)
    ;(async () => {
      try {
        if (typeof token !== 'string' || !token) throw new ApiError(400, 'link_expired', 'This link is missing its sign-in key.')
        await signedIn(await confirmEmailLink(token))
        goHome()
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
      }
    })()
  }, [token, signedIn])

  return (
    <View style={styles.root}>
      {error ? (
        <>
          <Text style={styles.title} accessibilityRole="header">
            That link didn’t work
          </Text>
          <Text style={styles.body}>{error}</Text>
          <Tappable feedback="scale" accessibilityRole="button" onPress={() => router.replace('/signin')} style={styles.button}>
            <Text style={styles.buttonText}>Back to sign in</Text>
          </Tappable>
        </>
      ) : (
        <>
          <ActivityIndicator color={colors.muted} />
          <Text style={[styles.body, { marginTop: 12 }]}>Signing you in…</Text>
        </>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, backgroundColor: colors.bg },
  title: { fontSize: 24, fontWeight: '700', color: colors.ink, marginBottom: space.md, textAlign: 'center' },
  body: { fontSize: type.body, lineHeight: 22, color: colors.muted, textAlign: 'center' },
  button: { marginTop: space.xl, backgroundColor: colors.accentMid, borderRadius: radius.md, paddingVertical: 14, paddingHorizontal: 28 },
  buttonText: { color: colors.accentOn, fontSize: type.body, fontWeight: '600' },
})
