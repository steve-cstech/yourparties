import { sha256 } from '../test-utils/node-crypto'

jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())
jest.mock('expo-crypto', () => require('../test-utils/node-crypto').expoCryptoMock())
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }))

import * as WebBrowser from 'expo-web-browser'
import type { Api } from '../src/api'
import { ApiError } from '../src/api'
import { confirmEmailLink, requestEmailLink, webSignIn } from '../src/auth'

const openAuthSession = WebBrowser.openAuthSessionAsync as jest.Mock

function fakeApi() {
  return {
    exchange: jest.fn(async (_code: string, _verifier: string) => ({ session: 's', email: 'host@example.com' })),
    requestEmailLink: jest.fn(async (_email: string, _challenge: string) => ({ ok: true as const })),
    confirmEmailLink: jest.fn(async (_token: string, _verifier: string) => ({ session: 's', email: 'host@example.com' })),
  }
}

test('Google: opens the start URL with a challenge, then redeems the code with its verifier', async () => {
  const api = fakeApi()
  openAuthSession.mockResolvedValueOnce({ type: 'success', url: 'https://www.yourparties.com/auth/app-complete?code=the-code' })
  const result = await webSignIn('google', api as unknown as Api)
  expect(result).toEqual({ session: 's', email: 'host@example.com' })

  const [url, redirect, options] = openAuthSession.mock.calls[0]
  // A verified https link, never the custom scheme another app could register.
  expect(redirect).toBe('https://www.yourparties.com/auth/app-complete')
  expect(options).toEqual({ preferUniversalLinks: true })
  const start = new URL(url)
  expect(start.pathname).toBe('/auth/oauth/google/start')
  const [code, verifier] = api.exchange.mock.calls[0]
  expect(code).toBe('the-code')
  // The verifier is never sent with the start URL, only its hash.
  expect(url).not.toContain(verifier)
  expect(start.searchParams.get('app')).toBe(sha256(verifier, 'base64url'))
})

test('a dismissed sheet is a cancel, not an error', async () => {
  const api = fakeApi()
  openAuthSession.mockResolvedValueOnce({ type: 'dismiss' })
  expect(await webSignIn('apple', api as unknown as Api)).toBeNull()
  expect(api.exchange).not.toHaveBeenCalled()
})

test("the server's error comes back as a readable ApiError", async () => {
  openAuthSession.mockResolvedValueOnce({ type: 'success', url: 'https://www.yourparties.com/auth/app-complete?error=rate' })
  const err = await webSignIn('google', fakeApi() as unknown as Api).catch((e: unknown) => e)
  expect(err).toBeInstanceOf(ApiError)
  expect(err).toMatchObject({ code: 'rate' })
})

test('email: the link is redeemed with the verifier whose challenge was sent, then forgotten', async () => {
  const api = fakeApi()
  await requestEmailLink('host@example.com', api as unknown as Api)
  const [, challenge] = api.requestEmailLink.mock.calls[0]
  await confirmEmailLink('t'.repeat(43), api as unknown as Api)
  const [, verifier] = api.confirmEmailLink.mock.calls[0]
  expect(sha256(verifier, 'base64url')).toBe(challenge)

  // Used up: a second tap on the same link has no verifier left to send.
  await expect(confirmEmailLink('t'.repeat(43), api as unknown as Api)).rejects.toMatchObject({ code: 'link_expired' })
})

test('email: a failed request leaves the stored verifier alone, so the earlier link still works', async () => {
  const api = fakeApi()
  await requestEmailLink('host@example.com', api as unknown as Api)
  const [, challenge] = api.requestEmailLink.mock.calls[0]

  api.requestEmailLink.mockRejectedValueOnce(new ApiError(429, 'rate_limited', 'Too many tries.'))
  await expect(requestEmailLink('host@example.com', api as unknown as Api)).rejects.toMatchObject({ code: 'rate_limited' })

  await confirmEmailLink('t'.repeat(43), api as unknown as Api)
  const [, verifier] = api.confirmEmailLink.mock.calls[0]
  expect(sha256(verifier, 'base64url')).toBe(challenge)
})

test('queryOf reads the redirect query, decoded, and skips a malformed pair', () => {
  const { queryOf } = require('../src/auth') as typeof import('../src/auth')
  const base = 'https://www.yourparties.com/auth/app-complete'
  expect(queryOf(`${base}?code=a%2Bb&error=x+y#frag`)).toEqual({ code: 'a+b', error: 'x y' })
  expect(queryOf(`${base}?bad=%E0%A4%A&code=ok`)).toEqual({ code: 'ok' })
  expect(queryOf(base)).toEqual({})
})

test('the web flow is offered on Android and on iOS 17.4 or later only', () => {
  const { webSignInSupported } = require('../src/auth') as typeof import('../src/auth')
  expect(webSignInSupported('android', 30)).toBe(true)
  expect(webSignInSupported('ios', '17.4')).toBe(true)
  expect(webSignInSupported('ios', '18.0')).toBe(true)
  expect(webSignInSupported('ios', '17.3')).toBe(false)
  expect(webSignInSupported('ios', '16.4')).toBe(false)
})
