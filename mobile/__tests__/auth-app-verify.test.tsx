import { render, screen, waitFor } from '@testing-library/react-native'

const params: { token?: string } = {}
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), dismissTo: jest.fn() },
  useLocalSearchParams: () => params,
}))
jest.mock('../src/auth', () => ({ confirmEmailLink: jest.fn() }))
jest.mock('../src/session', () => ({ useSession: () => ({ signedIn: jest.fn(async () => {}) }) }))

import { router } from 'expo-router'
import { ApiError } from '../src/api'
import { confirmEmailLink } from '../src/auth'
import AppVerify from '../app/auth/app-verify'

const confirm = confirmEmailLink as jest.Mock
const dismissTo = router.dismissTo as jest.Mock

beforeEach(() => {
  jest.clearAllMocks()
  delete params.token
})

// A screen that is already mounted can receive a newer link (the user asked for
// another email): the newer token must be redeemed, and the old error cleared.
test('redeems the first token once, re-runs for a newer token, and not for the same one', async () => {
  confirm.mockResolvedValue({ session: 's', email: 'host@example.com' })
  params.token = 'a'.repeat(43)
  const { rerender } = await render(<AppVerify />)
  await waitFor(() => expect(dismissTo).toHaveBeenCalledWith('/'))
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(confirm).toHaveBeenLastCalledWith('a'.repeat(43))

  await rerender(<AppVerify />)
  expect(confirm).toHaveBeenCalledTimes(1)

  params.token = 'b'.repeat(43)
  await rerender(<AppVerify />)
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2))
  expect(confirm).toHaveBeenLastCalledWith('b'.repeat(43))
})

test('a newer token clears the error the older one left', async () => {
  confirm.mockRejectedValueOnce(new ApiError(400, 'link_expired', 'This link was already used.'))
  params.token = 'a'.repeat(43)
  const { rerender } = await render(<AppVerify />)
  expect(await screen.findByText('This link was already used.')).toBeTruthy()

  confirm.mockResolvedValueOnce({ session: 's', email: 'host@example.com' })
  params.token = 'b'.repeat(43)
  await rerender(<AppVerify />)
  await waitFor(() => expect(dismissTo).toHaveBeenCalledWith('/'))
  expect(screen.queryByText('This link was already used.')).toBeNull()
})

// A link with no token at all must still say so, not spin forever.
test('a link with no token shows the missing-key error', async () => {
  await render(<AppVerify />)
  expect(await screen.findByText('This link is missing its sign-in key.')).toBeTruthy()
  expect(confirm).not.toHaveBeenCalled()
})
