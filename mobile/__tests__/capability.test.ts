import { ApiError } from '../src/api'
import { capabilityFor, withCapability } from '../src/capability'
import * as SecureStore from 'expo-secure-store'
import { clearSession, saveHostLink, setSession } from '../src/secure'

jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())

const SESSION = 's'.repeat(43)
const TOKEN = 'h'.repeat(43)
const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
beforeEach(() => store.clear())

const expired = () => new ApiError(401, 'session_expired', 'Sign in again')

describe('capabilityFor', () => {
  test('sends the held link and the session together', async () => {
    await saveHostLink({ slug: 'abcdefghij', hostToken: TOKEN })
    await setSession(SESSION)
    expect(await capabilityFor('abcdefghij')).toEqual({ hostToken: TOKEN, session: SESSION })
  })
  test('without a held link, the session alone; neither gives {}', async () => {
    await setSession(SESSION)
    expect(await capabilityFor('kkkkkkkkkk')).toEqual({ session: SESSION })
    await clearSession()
    expect(await capabilityFor('kkkkkkkkkk')).toEqual({})
  })
})

describe('withCapability', () => {
  beforeEach(async () => {
    await saveHostLink({ slug: 'abcdefghij', hostToken: TOKEN })
    await setSession(SESSION)
  })

  // Signing the session out is the api's job (createApi's onSessionExpired hook, see
  // api.test.ts); withCapability only retries with the link.
  test('retries once with the link alone after an expired session', async () => {
    const call = jest.fn().mockRejectedValueOnce(expired()).mockResolvedValueOnce('ok')
    expect(await withCapability('abcdefghij', call)).toBe('ok')
    expect(call).toHaveBeenCalledTimes(2)
    expect(call).toHaveBeenNthCalledWith(1, { hostToken: TOKEN, session: SESSION })
    expect(call).toHaveBeenNthCalledWith(2, { hostToken: TOKEN })
  })

  test('without a held link an expired session rethrows, no retry', async () => {
    const call = jest.fn().mockRejectedValue(expired())
    await expect(withCapability('kkkkkkkkkk', call)).rejects.toBeInstanceOf(ApiError)
    expect(call).toHaveBeenCalledTimes(1)
  })

  test('with no slug the session goes alone', async () => {
    const call = jest.fn().mockResolvedValue('ok')
    await withCapability(undefined, call)
    expect(call).toHaveBeenCalledWith({ session: SESSION })
  })

  test('a 403 rethrows without a retry', async () => {
    const call = jest.fn().mockRejectedValue(new ApiError(403, 'forbidden', 'No'))
    await expect(withCapability('abcdefghij', call)).rejects.toMatchObject({ status: 403 })
    expect(call).toHaveBeenCalledTimes(1)
  })
})
