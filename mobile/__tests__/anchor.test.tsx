import { Text } from 'react-native'
import { Stack, router } from 'expo-router'
import { act, renderRouter, screen } from 'expo-router/testing-library'
// The layout file sets up notifications when it loads; the OS is not under test here.
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => {}),
  AndroidImportance: { DEFAULT: 3 },
}))
import { unstable_settings } from '../app/_layout'
import { goHome } from '../src/ui'

// A link that opens the app cold lands on a deep route with nothing behind it, so
// Back and swipe-back had nowhere to go. The root layout's anchor puts My parties
// underneath whichever route the link opens.
const routes = {
  _layout: { default: () => <Stack screenOptions={{ headerShown: false }} />, unstable_settings },
  index: () => <Text>My parties</Text>,
  'party/[slug]': () => <Text>Dashboard</Text>,
}

test('the root layout anchors on My parties', () => {
  expect(unstable_settings).toEqual({ anchor: 'index' })
})

test('a cold-opened deep route has My parties behind it', async () => {
  await renderRouter(routes, { initialUrl: '/party/abcdefghij' })
  expect(await screen.findByText('Dashboard')).toBeTruthy()
  expect(router.canGoBack()).toBe(true)
})

// With the anchor already underneath, replace('/') would swap the deep route for a
// second My parties and leave [index, index]: Back would show My parties again.
// goHome pops to the one that is there.
test('goHome from a cold-opened route leaves one My parties, with nothing behind it', async () => {
  await renderRouter(routes, { initialUrl: '/party/abcdefghij' })
  expect(await screen.findByText('Dashboard')).toBeTruthy()
  await act(async () => goHome())
  expect(await screen.findByText('My parties')).toBeTruthy()
  expect(router.canGoBack()).toBe(false)
})

test('replace(/) from the same place would leave a second My parties behind (why goHome exists)', async () => {
  await renderRouter(routes, { initialUrl: '/party/abcdefghij' })
  expect(await screen.findByText('Dashboard')).toBeTruthy()
  await act(async () => router.replace('/'))
  expect(await screen.findByText('My parties')).toBeTruthy()
  expect(router.canGoBack()).toBe(true)
})
