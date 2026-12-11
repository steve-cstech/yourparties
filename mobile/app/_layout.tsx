import * as Notifications from 'expo-notifications'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { Platform } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { ConfigProvider } from '../src/config-provider'
import { useNotificationTaps } from '../src/push'
import { ensureFreshInstall } from '../src/secure'
import { SessionProvider } from '../src/session'

// The screen a cold-opened link (a host link, an emailed sign-in) has underneath it, so
// swipe-back and Back have somewhere to go. `anchor` is the name expo-router 58 reads.
export const unstable_settings = { anchor: 'index' }

// SDK 58 shows foreground notifications by default; say so explicitly: a banner and
// the list, no sound, no badge.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
})
// Android 8+ needs a channel; the server sends channelId 'default'.
if (Platform.OS === 'android') {
  void Notifications.setNotificationChannelAsync('default', {
    name: 'Guest replies',
    importance: Notifications.AndroidImportance.DEFAULT,
    sound: null,
  }).catch(() => {})
}

// Mounted with the navigator, after the fresh-install check, so a tap that
// launched the app opens its party once there is a stack to push onto.
function NotificationTaps() {
  useNotificationTaps()
  return null
}

export default function RootLayout() {
  // Nothing may read the Keychain before a fresh install has wiped it (secure.ts).
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let live = true
    void ensureFreshInstall().then(() => live && setReady(true))
    return () => {
      live = false
    }
  }, [])
  if (!ready) return null
  return (
    // The root for Gesture Handler (sheets' own Modals carry another).
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ConfigProvider>
          <SessionProvider>
            <NotificationTaps />
            <StatusBar style="dark" />
            <Stack screenOptions={{ headerShown: false }} />
          </SessionProvider>
        </ConfigProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}
