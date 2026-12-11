jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }))

const mockShare = jest.fn(async (..._a: unknown[]) => ({ ok: true }))
let mockFail = false
jest.mock('../src/api', () => {
  const actual = jest.requireActual('../src/api')
  return { ...actual, api: { share: (...a: unknown[]) => mockShare(...a).then((r) => { if (mockFail) throw new Error('x'); return r }) } }
})

import * as Clipboard from 'expo-clipboard'
import * as SecureStore from 'expo-secure-store'
import { Linking, Share } from 'react-native'
import { nextPartyHeading as webNextPartyHeading, passOnShareMessage as webPassOnMessage } from '../../src/lib/pass-on-text'
import { ApiError } from '../src/api'
import { saveHostLink, setSession } from '../src/secure'
import { inviteText, nextPartyHeading, passOnMessage, shareInvite, whatsappUrl } from '../src/share'

const URL_ = 'https://www.yourparties.com/p/abcdefghij'
const TOKEN = 'h'.repeat(43)
const SESSION = 's'.repeat(43)
const cap = { hostToken: TOKEN }
const store = (SecureStore as unknown as { __store: Map<string, string> }).__store

beforeEach(async () => {
  jest.clearAllMocks()
  mockFail = false
  store.clear()
  // The held link: shareInvite finds the party's capability itself.
  await saveHostLink({ slug: 'abcdefghij', hostToken: TOKEN })
})

// The share log goes through withCapability: link and session together, and an
// expired session retries with the link alone, so the log isn't lost.
test('the share is logged with the held link and the session together', async () => {
  await setSession(SESSION)
  await shareInvite('copy', 'abcdefghij', URL_)
  expect(mockShare).toHaveBeenCalledWith('abcdefghij', 'copy', { hostToken: TOKEN, session: SESSION })
})

test('an expired session logs again with the link alone', async () => {
  await setSession(SESSION)
  mockShare
    .mockRejectedValueOnce(new ApiError(401, 'session_expired', 'Sign in again'))
    .mockResolvedValueOnce({ ok: true })
  await shareInvite('copy', 'abcdefghij', URL_)
  expect(mockShare).toHaveBeenCalledTimes(2)
  expect(mockShare).toHaveBeenNthCalledWith(1, 'abcdefghij', 'copy', { hostToken: TOKEN, session: SESSION })
  expect(mockShare).toHaveBeenNthCalledWith(2, 'abcdefghij', 'copy', { hostToken: TOKEN })
})

test('copy puts the guest url on the clipboard and logs copy', async () => {
  await shareInvite('copy', 'abcdefghij', URL_)
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(URL_)
  expect(mockShare).toHaveBeenCalledWith('abcdefghij', 'copy', cap)
})

test('whatsapp opens wa.me with the encoded invite and logs whatsapp', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue()
  await shareInvite('whatsapp', 'abcdefghij', URL_)
  expect(open).toHaveBeenCalledWith(`https://wa.me/?text=${encodeURIComponent(`You're invited! ${URL_}`)}`)
  expect(mockShare).toHaveBeenCalledWith('abcdefghij', 'whatsapp', cap)
})

test('share sheet shares the invite text; qr only logs', async () => {
  const sheet = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined })
  await shareInvite('share_sheet', 'abcdefghij', URL_)
  expect(sheet).toHaveBeenCalledWith({ message: inviteText(URL_) })
  await shareInvite('qr', 'abcdefghij', URL_)
  expect(mockShare).toHaveBeenLastCalledWith('abcdefghij', 'qr', cap)
  expect(whatsappUrl('a b')).toBe('https://wa.me/?text=a%20b')
})

test('a failed share log never throws', async () => {
  mockFail = true
  await expect(shareInvite('copy', 'abcdefghij', URL_)).resolves.toBeUndefined()
})

// ---- "Pass it on" ----

test.each([
  ['Summer BBQ', 'Sam'],
  ['Summer BBQ', null],
  ["Sam's 30th", null],
  ["James’ 40th", '  '],
  ['🎉 party', null],
  ['  Pizza night ', 'Alex '],
])('the pass-on message for %j / %j is the web’s, word for word', (title, hostName) => {
  expect(passOnMessage({ title, hostName, url: URL_ })).toBe(webPassOnMessage({ title, hostName, url: URL_ }))
})

test.each([['Jo'], [' Jo '], [null], [''], ['  ']])(
  'the next party’s heading for %j is the web’s, word for word',
  (hostName) => {
    expect(nextPartyHeading(hostName)).toBe(webNextPartyHeading(hostName))
  },
)

test('with no host name the next party’s heading still reads', () => {
  expect(nextPartyHeading(null)).toBe('The next one is on')
  expect(nextPartyHeading('  ')).toBe('The next one is on')
  expect(nextPartyHeading(' Jo ')).toBe('Jo is hosting the next one')
})

test('the pass-on message names the host and ends with the guest link', () => {
  expect(passOnMessage({ title: 'Summer BBQ', hostName: 'Sam', url: URL_ })).toBe(
    `Sam is passing it on — who’s hosting next? ${URL_}`,
  )
})

test('a message is what each channel sends, and the share is logged as pass_on', async () => {
  const msg = passOnMessage({ title: 'Summer BBQ', hostName: 'Sam', url: URL_ })
  const pass = { message: msg, surface: 'pass_on' as const }
  await shareInvite('copy', 'abcdefghij', URL_, pass)
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(msg)
  expect(mockShare).toHaveBeenLastCalledWith('abcdefghij', 'copy', cap, 'pass_on')
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue()
  await shareInvite('whatsapp', 'abcdefghij', URL_, pass)
  expect(open).toHaveBeenCalledWith(whatsappUrl(msg))
  expect(mockShare).toHaveBeenLastCalledWith('abcdefghij', 'whatsapp', cap, 'pass_on')
  const sheet = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined })
  await shareInvite('share_sheet', 'abcdefghij', URL_, pass)
  expect(sheet).toHaveBeenCalledWith({ message: msg })
  expect(mockShare).toHaveBeenLastCalledWith('abcdefghij', 'share_sheet', cap, 'pass_on')
})

