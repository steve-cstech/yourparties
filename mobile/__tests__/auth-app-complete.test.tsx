import { render } from '@testing-library/react-native'

jest.mock('expo-router', () => ({
  router: { canGoBack: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
}))

import { router } from 'expo-router'
import AuthComplete from '../app/auth/app-complete'

const canGoBack = router.canGoBack as jest.Mock
const back = router.back as jest.Mock
const dismissTo = router.dismissTo as jest.Mock

beforeEach(() => jest.clearAllMocks())

// On Android the OAuth redirect reaches the router and pushes this route on top
// of the sign-in screen while the sheet's result goes to that screen. It must get
// out of the way — back to the screen underneath (which keeps any error the sheet
// result set), or home when there is nothing underneath — never a fresh /signin.
test('auth/app-complete goes back when it can', async () => {
  canGoBack.mockReturnValue(true)
  const { toJSON } = await render(<AuthComplete />)
  expect(toJSON()).toBeNull()
  expect(back).toHaveBeenCalledTimes(1)
  expect(dismissTo).not.toHaveBeenCalled()
})

test('auth/app-complete goes home when there is nothing to go back to', async () => {
  canGoBack.mockReturnValue(false)
  await render(<AuthComplete />)
  expect(back).not.toHaveBeenCalled()
  expect(dismissTo).toHaveBeenCalledWith('/')
})
