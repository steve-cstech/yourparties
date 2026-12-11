import * as AppleAuthentication from 'expo-apple-authentication'
import { useEffect, useState } from 'react'
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { ApiError } from '../src/api'
import { appleNativeSignIn, requestEmailLink, webSignIn, webSignInSupported } from '../src/auth'
import { useConfig } from '../src/config-provider'
import { useSession } from '../src/session'
import { colors, radius, space, type } from '../src/theme'
import { Tappable } from '../src/tappable'
import { goHome } from '../src/ui'

// Optional, like the web: signing in only makes a host's own parties findable and
// turns on notifications. It never gates creating or hosting. Apple is native on
// iOS and the web flow on Android; Google is the web flow everywhere. A method the
// server has switched off is hidden, as on /signin. The config was read at launch
// (ConfigProvider); while it failed, the social buttons stay hidden and email works.
export default function SignIn() {
  const { signedIn } = useSession()
  const { status: configStatus, signIn: config } = useConfig()
  const [appleNativeAvailable, setAppleNativeAvailable] = useState(false)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (Platform.OS === 'ios') AppleAuthentication.isAvailableAsync().then(setAppleNativeAvailable, () => {})
  }, [])

  async function run(flow: () => Promise<Parameters<typeof signedIn>[0] | null>) {
    setBusy(true)
    setError(null)
    try {
      const result = await flow()
      if (result) {
        await signedIn(result)
        goHome()
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function sendLink() {
    const address = email.trim()
    if (!address) return setError('Enter your email address.')
    setBusy(true)
    setError(null)
    try {
      await requestEmailLink(address)
      setSentTo(address)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const showAppleNative = Platform.OS === 'ios' && appleNativeAvailable && !!config?.appleNative
  const showAppleWeb = Platform.OS === 'android' && !!config?.appleWeb
  const showGoogle = webSignInSupported() && !!config?.google

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title} accessibilityRole="header">
          Sign in
        </Text>
        <Text style={styles.body}>
          Keep your parties in one place and get told when guests reply. You don’t need an account to host.
        </Text>

        {configStatus === 'loading' ? (
          <ActivityIndicator color={colors.muted} style={styles.section} />
        ) : (
          <View style={styles.section}>
            {showAppleNative && (
              <AppleAuthentication.AppleAuthenticationButton
                buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
                buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                cornerRadius={12}
                style={styles.appleButton}
                onPress={() => !busy && run(() => appleNativeSignIn())}
              />
            )}
            {showAppleWeb && (
              <Tappable feedback="scale" accessibilityRole="button" disabled={busy} onPress={() => run(() => webSignIn('apple'))} style={styles.provider}>
                <Text style={styles.providerText}>Continue with Apple</Text>
              </Tappable>
            )}
            {showGoogle && (
              <Tappable feedback="scale" accessibilityRole="button" disabled={busy} onPress={() => run(() => webSignIn('google'))} style={styles.provider}>
                <Text style={styles.providerText}>Continue with Google</Text>
              </Tappable>
            )}
          </View>
        )}

        <View style={styles.section}>
          {sentTo ? (
            <View style={styles.notice}>
              <Text style={styles.noticeTitle}>Check your email</Text>
              <Text style={styles.body}>
                We sent a sign-in link to {sentTo}. Open it on this phone. It works once, for 20 minutes.
              </Text>
              <Tappable accessibilityRole="button" onPress={() => setSentTo(null)} style={styles.linkButton} hitSlop={{ top: 12, bottom: 12 }}>
                <Text style={styles.linkText}>Use a different email</Text>
              </Tappable>
            </View>
          ) : (
            <>
              <Text style={styles.label}>Or get a link by email</Text>
              <TextInput
                accessibilityLabel="Email address"
                autoCapitalize="none"
                autoComplete="email"
                autoCorrect={false}
                inputMode="email"
                keyboardType="email-address"
                onChangeText={setEmail}
                onSubmitEditing={sendLink}
                placeholder="you@example.com"
                placeholderTextColor={colors.muted}
                returnKeyType="send"
                style={styles.input}
                textContentType="emailAddress"
                value={email}
              />
              <Tappable feedback="scale" accessibilityRole="button" disabled={busy} onPress={sendLink} style={styles.primary}>
                <Text style={styles.primaryText}>Email me a link</Text>
              </Tappable>
            </>
          )}
        </View>

        {error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        {busy && <ActivityIndicator color={colors.muted} style={styles.section} />}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: space.xl, paddingTop: 72 },
  title: { fontSize: type.title, fontWeight: '700', color: colors.ink, marginBottom: space.sm },
  body: { fontSize: type.body, lineHeight: 22, color: colors.muted },
  section: { marginTop: space.xl },
  appleButton: { height: 50, marginBottom: space.md },
  provider: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: space.md,
  },
  providerText: { color: colors.ink, fontSize: type.body, fontWeight: '600' },
  label: { color: colors.ink, fontSize: type.label, fontWeight: '600', marginBottom: space.sm },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: space.md,
    fontSize: type.body,
    color: colors.ink,
  },
  primary: { marginTop: space.md, backgroundColor: colors.accentMid, borderRadius: radius.md, paddingVertical: 14, alignItems: 'center' },
  primaryText: { color: colors.accentOn, fontSize: type.body, fontWeight: '600' },
  notice: { backgroundColor: colors.accentTint, borderRadius: radius.md, padding: space.lg },
  noticeTitle: { color: colors.ink, fontSize: 17, fontWeight: '700', marginBottom: 6 },
  linkButton: { marginTop: 10, alignSelf: 'flex-start' },
  linkText: { color: colors.ink, fontSize: type.label, textDecorationLine: 'underline' },
  error: { marginTop: space.lg, color: colors.pop, fontSize: type.label, fontWeight: '600' },
})
