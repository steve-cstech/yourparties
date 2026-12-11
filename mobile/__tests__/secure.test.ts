import { memorySecureStore } from '../test-utils/memory-secure-store'

jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())

import * as SecureStore from 'expo-secure-store'
import {
  clearSession,
  getHostLinks,
  getSession,
  onHostLinksChanged,
  removeHostLink,
  saveHostLink,
  setSession,
} from '../src/secure'

const store = (SecureStore as unknown as ReturnType<typeof memorySecureStore>).__store

beforeEach(() => store.clear())

test('keeps and forgets the session', async () => {
  expect(await getSession()).toBeNull()
  await setSession('session-1')
  expect(await getSession()).toBe('session-1')
  await clearSession()
  expect(await getSession()).toBeNull()
})

test('holds each host link under its own key, once per party', async () => {
  await saveHostLink({ slug: 'abcdefghij', hostToken: 'token-1' })
  await saveHostLink({ slug: 'klmnopqrst', hostToken: 'token-2' })
  await saveHostLink({ slug: 'abcdefghij', hostToken: 'token-3' })
  expect(await getHostLinks()).toEqual([
    { slug: 'abcdefghij', hostToken: 'token-3' },
    { slug: 'klmnopqrst', hostToken: 'token-2' },
  ])
  expect(store.get('yp.host.abcdefghij')).toBe('token-3')

  await removeHostLink('abcdefghij')
  expect(await getHostLinks()).toEqual([{ slug: 'klmnopqrst', hostToken: 'token-2' }])
  expect(store.has('yp.host.abcdefghij')).toBe(false)
})

test('refuses a slug that is not a party slug, so it can never shape a key', async () => {
  await expect(saveHostLink({ slug: '../session', hostToken: 't' })).rejects.toThrow()
  expect(store.size).toBe(0)
})

test('survives a corrupted index', async () => {
  store.set('yp.hostLinks', '{not json')
  expect(await getHostLinks()).toEqual([])
  store.set('yp.hostLinks', JSON.stringify(['abcdefghij', 42, 'BAD SLUG']))
  store.set('yp.host.abcdefghij', 'token-1')
  expect(await getHostLinks()).toEqual([{ slug: 'abcdefghij', hostToken: 'token-1' }])
})

test('tells listeners after a save or removal, and a failing listener never fails the save', async () => {
  const heard = jest.fn()
  const offHeard = onHostLinksChanged(heard)
  const offBroken = onHostLinksChanged(() => {
    throw new Error('listener broke')
  })
  await expect(saveHostLink({ slug: 'abcdefghij', hostToken: 'token-1' })).resolves.toBeUndefined()
  await removeHostLink('abcdefghij')
  expect(heard).toHaveBeenCalledTimes(2)
  offHeard()
  offBroken()
  await saveHostLink({ slug: 'abcdefghij', hostToken: 'token-2' })
  expect(heard).toHaveBeenCalledTimes(2)
})

// Two links opened in quick succession: each save reads the slug list, adds to it
// and writes it back, so overlapping saves would lose one. They run one at a time.
test('saves and removals that overlap all land', async () => {
  await Promise.all([
    saveHostLink({ slug: 'abcdefghij', hostToken: 'token-1' }),
    saveHostLink({ slug: 'klmnopqrst', hostToken: 'token-2' }),
    saveHostLink({ slug: 'uvwxyzabcd', hostToken: 'token-3' }),
  ])
  expect((await getHostLinks()).map((h) => h.slug)).toEqual(['abcdefghij', 'klmnopqrst', 'uvwxyzabcd'])

  await Promise.all([
    removeHostLink('abcdefghij'),
    saveHostLink({ slug: 'efghijklmn', hostToken: 'token-4' }),
    removeHostLink('uvwxyzabcd'),
  ])
  expect((await getHostLinks()).map((h) => h.slug)).toEqual(['klmnopqrst', 'efghijklmn'])
})

test('a failed write does not stop the next one', async () => {
  const spy = jest.spyOn(SecureStore, 'setItemAsync').mockImplementationOnce(async () => {
    throw new Error('keychain busy')
  })
  const first = saveHostLink({ slug: 'abcdefghij', hostToken: 'token-1' })
  const second = saveHostLink({ slug: 'klmnopqrst', hostToken: 'token-2' })
  await expect(first).rejects.toThrow('keychain busy')
  await expect(second).resolves.toBeUndefined()
  spy.mockRestore()
  expect((await getHostLinks()).map((h) => h.slug)).toEqual(['klmnopqrst'])
})
