import Constants from 'expo-constants'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AppState, Linking, Platform, StyleSheet, Text, View } from 'react-native'
import type { AppConfig } from '../../src/lib/app-api-types'
import { api as defaultApi, type Api } from './api'
import { colors, radius, space, type } from './theme'
import { Tappable } from './tappable'
import { isOlderVersion } from './version'

// GET /config, read at launch and shared with every screen. If that read failed,
// coming back to the app reads it again, so Google and Apple sign-in return without
// a restart. An old build is
// told to update (with a store button only when that platform's link exists).
// Everything else fails open: a failed fetch, a timeout, or a version string that
// won't parse leaves the app running as normal — one bad deploy or no signal
// must never lock everyone out.

type State =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; config: AppConfig }

interface ConfigContextValue {
  status: State['status']
  signIn: AppConfig['signIn'] | null
}

const ConfigContext = createContext<ConfigContextValue | null>(null)

const FETCH_TIMEOUT_MS = 8_000

// One read of /config, given up on after FETCH_TIMEOUT_MS. `cancel` clears the timer.
function readConfig(api: Api): { result: Promise<AppConfig>; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), FETCH_TIMEOUT_MS)
  })
  return { result: Promise.race([api.config(), timeout]), cancel: () => clearTimeout(timer) }
}

export function ConfigProvider({
  children,
  api = defaultApi,
  appVersion = Constants.expoConfig?.version,
  platform = Platform.OS,
}: {
  children: ReactNode
  api?: Api
  appVersion?: string
  platform?: typeof Platform.OS
}) {
  const [state, setState] = useState<State>({ status: 'loading' })

  useEffect(() => {
    let live = true
    const { result, cancel } = readConfig(api)
    result.then(
      (config) => live && setState({ status: 'ready', config }),
      () => live && setState({ status: 'failed' }),
    )
    return () => {
      live = false
      cancel()
    }
  }, [api])

  // While the read has failed, each return to the app tries once more, with the same
  // timeout. One try at a time; a failed retry stays 'failed' for the next return.
  const failed = state.status === 'failed'
  useEffect(() => {
    if (!failed) return
    let live = true
    let reading = false
    let cancel = () => {}
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || reading) return
      reading = true
      const read = readConfig(api)
      cancel = read.cancel
      read.result.then(
        (config) => live && setState({ status: 'ready', config }),
        () => {},
      ).finally(() => {
        cancel()
        reading = false
      })
    })
    return () => {
      live = false
      sub.remove()
      cancel()
    }
  }, [failed, api])

  const value = useMemo<ConfigContextValue>(
    () => ({ status: state.status, signIn: state.status === 'ready' ? state.config.signIn : null }),
    [state],
  )

  if (state.status === 'ready' && isOlderVersion(appVersion, state.config.minAppVersion)) {
    const storeUrl = platform === 'ios' || platform === 'android' ? state.config.storeUrls[platform] : null
    return <UpdateScreen storeUrl={storeUrl} />
  }

  return <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>
}

function UpdateScreen({ storeUrl }: { storeUrl: string | null }) {
  return (
    <View style={styles.root}>
      <Text style={styles.title} accessibilityRole="header">
        Please update YourParties
      </Text>
      <Text style={styles.body}>This version is too old to talk to the server. Update the app to carry on.</Text>
      {storeUrl && (
        <Tappable feedback="scale" accessibilityRole="button" onPress={() => Linking.openURL(storeUrl).catch(() => {})} style={styles.button}>
          <Text style={styles.buttonText}>Open the store</Text>
        </Tappable>
      )}
    </View>
  )
}

export function useConfig(): ConfigContextValue {
  const value = useContext(ConfigContext)
  if (!value) throw new Error('useConfig outside ConfigProvider')
  return value
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, backgroundColor: colors.bg },
  title: { fontSize: 24, fontWeight: '700', color: colors.ink, marginBottom: space.md, textAlign: 'center' },
  body: { fontSize: type.body, lineHeight: 22, color: colors.muted, textAlign: 'center' },
  button: { marginTop: space.xl, backgroundColor: colors.accentMid, borderRadius: radius.md, paddingVertical: 14, paddingHorizontal: 28 },
  buttonText: { color: colors.accentOn, fontSize: type.body, fontWeight: '600' },
})
