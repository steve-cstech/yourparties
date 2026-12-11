import '@testing-library/react-native/matchers'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { router } from 'expo-router'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { Button, ErrorText, Field, Screen } from '../src/ui'

jest.mock('expo-router', () => ({
  router: { canGoBack: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
}))
const canGoBack = router.canGoBack as jest.Mock
const back = router.back as jest.Mock
const dismissTo = router.dismissTo as jest.Mock

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }

beforeEach(() => jest.clearAllMocks())

test('Button exposes busy and disabled state and blocks presses while busy', async () => {
  const onPress = jest.fn()
  await render(<Button title="Save" onPress={onPress} busy />)
  const b = screen.getByRole('button')
  expect(b).toBeBusy()
  expect(b).toBeDisabled()
  fireEvent.press(b)
  expect(onPress).not.toHaveBeenCalled()
})

test('Button presses when idle', async () => {
  const onPress = jest.fn()
  await render(<Button title="Save" onPress={onPress} />)
  fireEvent.press(screen.getByRole('button'))
  expect(onPress).toHaveBeenCalledTimes(1)
})

test('Field labels its input for assistive tech', async () => {
  await render(<Field label="Title" value="" onChangeText={() => {}} />)
  expect(screen.getByLabelText('Title')).toBeTruthy()
})

test('ErrorText is an alert', async () => {
  await render(<ErrorText>Nope</ErrorText>)
  expect(screen.getByRole('alert')).toBeTruthy()
})

// A link that opened the app cold has nothing behind it, so router.back() does
// nothing and Back looked dead. With nothing behind, Back goes home instead.
test('Back goes back when there is a screen behind', async () => {
  canGoBack.mockReturnValue(true)
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <Screen back title="Party">
        <ErrorText>x</ErrorText>
      </Screen>
    </SafeAreaProvider>,
  )
  await fireEvent.press(screen.getByRole('button', { name: 'Back' }))
  expect(back).toHaveBeenCalledTimes(1)
  expect(dismissTo).not.toHaveBeenCalled()
})

test('Back goes home when nothing is behind it (a cold-opened link)', async () => {
  canGoBack.mockReturnValue(false)
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <Screen back title="Party">
        <ErrorText>x</ErrorText>
      </Screen>
    </SafeAreaProvider>,
  )
  await fireEvent.press(screen.getByRole('button', { name: 'Back' }))
  expect(back).not.toHaveBeenCalled()
  expect(dismissTo).toHaveBeenCalledWith('/')
})
