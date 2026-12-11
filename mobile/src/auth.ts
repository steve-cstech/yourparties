import * as AppleAuthentication from 'expo-apple-authentication'
import { Platform } from 'react-native'
import * as WebBrowser from 'expo-web-browser'
import type { AppSessionResult } from '../../src/lib/app-api-types'
import { api as defaultApi, ApiError, type Api } from './api'
import { AUTH_COMPLETE_URL, SITE_URL } from './config'
import { challengeFor, newVerifier } from './pkce'
import { clearPendingVerifier, getPendingVerifier, setPendingVerifier } from './secure'

// The three ways in, all ending in a session for the same `hosts` account the web
// uses. Each returns the result, or null when the user cancelled.

// Email: the link opens /auth/app-verify, which this app claims, and is redeemed
// with the verifier stored here. A successful request replaces the verifier, so
// only the newest email's link works; a failed one (offline, rate-limited) leaves
// the stored verifier alone, so the link already in the inbox still works.
export async function requestEmailLink(email: string, api: Api = defaultApi): Promise<void> {
  const verifier = newVerifier()
  await api.requestEmailLink(email, await challengeFor(verifier))
  await setPendingVerifier(verifier)
}

export async function confirmEmailLink(token: string, api: Api = defaultApi): Promise<AppSessionResult> {
  const verifier = await getPendingVerifier()
  if (!verifier) {
    throw new ApiError(400, 'link_expired', 'This link was sent to a different phone, or was already used. Ask for a new one.')
  }
  const result = await api.confirmEmailLink(token, verifier)
  await clearPendingVerifier()
  return result
}

// The query of the redirect the sheet returns. Parsed by hand: expo-linking's parse
// also resolves the dev server's host, and React Native's URLSearchParams is partial.
export function queryOf(url: string): Record<string, string> {
  const query = url.split('#')[0].split('?')[1] ?? ''
  const out: Record<string, string> = {}
  for (const pair of query.split('&')) {
    if (!pair) continue
    const [key, value = ''] = pair.split('=')
    try {
      out[decodeURIComponent(key)] = decodeURIComponent(value.replace(/\+/g, ' '))
    } catch {
      // A malformed escape: skip the pair.
    }
  }
  return out
}

const WEB_ERRORS: Record<string, string> = {
  denied: 'Sign-in was cancelled.',
  rate: 'Too many sign-in attempts. Please wait a few minutes and try again.',
}

// The web flow returns through an https universal link, which the iOS sign-in sheet
// can wait for from iOS 17.4. Below that it can only wait for a custom scheme, which
// we don't use (see AUTH_COMPLETE_URL), so the web-flow buttons are hidden there;
// email and native Apple still work. Android always returns through the App Link.
export function webSignInSupported(os: string = Platform.OS, version: string | number = Platform.Version): boolean {
  if (os === 'android') return true
  if (os !== 'ios') return false
  const [major = 0, minor = 0] = String(version).split('.').map(Number)
  return major > 17 || (major === 17 && minor >= 4)
}

// Google, and Apple on Android: the web's OAuth flow in the system sign-in sheet
// (never an embedded web view, which Google blocks). The server hands back a code
// bound to this device's challenge, which only this verifier can redeem.
export async function webSignIn(provider: 'google' | 'apple', api: Api = defaultApi): Promise<AppSessionResult | null> {
  const verifier = newVerifier()
  const url = `${SITE_URL}/auth/oauth/${provider}/start?app=${await challengeFor(verifier)}`
  const result = await WebBrowser.openAuthSessionAsync(url, AUTH_COMPLETE_URL, { preferUniversalLinks: true })
  // Dismissed or cancelled. Includes a failure before the server could tell this was
  // the app (a lost state cookie), which shows the web sign-in page in the sheet.
  if (result.type !== 'success') return null
  const { code, error = 'oauth' } = queryOf(result.url)
  if (!code) {
    throw new ApiError(400, error, WEB_ERRORS[error] ?? "That sign-in didn't work. Please try again.")
  }
  return api.exchange(code, verifier)
}

// Apple on iOS: native, with a nonce the server minted and will check once.
export async function appleNativeSignIn(api: Api = defaultApi): Promise<AppSessionResult | null> {
  const { nonce } = await api.appleNonce()
  let credential: AppleAuthentication.AppleAuthenticationCredential
  try {
    credential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
      nonce,
    })
  } catch (err) {
    if ((err as { code?: string } | null)?.code === 'ERR_REQUEST_CANCELED') return null
    throw err
  }
  if (!credential.identityToken || !credential.authorizationCode) {
    throw new ApiError(400, 'apple_failed', "Sign in with Apple didn't work. Please try again.")
  }
  return api.appleSignIn({
    identityToken: credential.identityToken,
    authorizationCode: credential.authorizationCode,
    nonce,
    fullName: credential.fullName
      ? { givenName: credential.fullName.givenName, familyName: credential.fullName.familyName }
      : null,
  })
}
