jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())

// An in-memory documents folder: mockFiles exist once created, and `mockFailCreate` makes
// the next create throw (a phone that can't write the marker).
const mockFiles = new Set<string>()
let mockFailCreate = false
jest.mock('expo-file-system', () => ({
  Paths: { document: 'doc:' },
  File: class {
    uri: string
    constructor(dir: string, name: string) {
      this.uri = dir + name
    }
    get exists() {
      return mockFiles.has(this.uri)
    }
    create() {
      if (mockFailCreate) throw new Error('read-only')
      mockFiles.add(this.uri)
    }
    async write() {}
  },
}))

import * as SecureStore from 'expo-secure-store'
import {
  addPendingSignOut,
  ensureFreshInstall,
  getHostLinks,
  getNotificationsOff,
  getPendingSignOuts,
  getPendingVerifier,
  getSession,
  resetFreshInstallCheck,
  saveHostLink,
  setNotificationsOff,
  setPendingVerifier,
  setSession,
} from '../src/secure'

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
const TOKEN = 'a'.repeat(43)

async function fill() {
  await setSession('session-token')
  await setPendingVerifier('verifier')
  await setNotificationsOff(true, false)
  await addPendingSignOut('p'.repeat(43))
  await saveHostLink({ slug: 'abcdef', hostToken: TOKEN })
  await saveHostLink({ slug: 'ghijkl', hostToken: TOKEN })
}

beforeEach(() => {
  store.clear()
  mockFiles.clear()
  mockFailCreate = false
  resetFreshInstallCheck()
})

test('a fresh install (no marker) wipes every key the app keeps, then marks itself', async () => {
  await fill()
  await ensureFreshInstall()
  expect(store.size).toBe(0)
  expect(await getSession()).toBeNull()
  expect(await getPendingVerifier()).toBeNull()
  expect(await getNotificationsOff()).toBe(false)
  expect(await getPendingSignOuts()).toEqual([])
  expect(await getHostLinks()).toEqual([])
  expect(mockFiles.has('doc:yp-installed')).toBe(true)
})

test('an install that has started before (marker present) keeps everything', async () => {
  mockFiles.add('doc:yp-installed')
  await fill()
  await ensureFreshInstall()
  expect(await getSession()).toBe('session-token')
  expect((await getHostLinks()).map((h) => h.slug)).toEqual(['abcdef', 'ghijkl'])
})

test('if the marker cannot be written, nothing is wiped (no sign-out on every launch)', async () => {
  mockFailCreate = true
  await fill()
  await ensureFreshInstall()
  expect(await getSession()).toBe('session-token')
  expect((await getHostLinks()).length).toBe(2)
})

test('runs once per launch: a sign-in after the check survives a second call', async () => {
  await ensureFreshInstall()
  await setSession('new-session')
  mockFiles.clear() // even if the marker vanished mid-session
  await ensureFreshInstall()
  expect(await getSession()).toBe('new-session')
})
