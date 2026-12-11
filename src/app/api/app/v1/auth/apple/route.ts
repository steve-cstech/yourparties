import type { AppSessionResult } from '@/lib/app-api-types'
import { appJson, appRoute, AppApiError, readJson, tooManyRequests } from '@/lib/app-api'
import { consumeAppleNonce } from '@/lib/app-auth'
import { createSession } from '@/lib/host-auth'
import { logEvent } from '@/lib/events'
import { reportError } from '@/lib/monitoring'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import {
  EmailLinkRequiredError,
  appleNativeEnabled,
  appleNativeName,
  exchangeAppleCode,
  exchangedAppleSub,
  signInWithIdentity,
  storeAppleRevokeToken,
  verifyAppleNativeIdToken,
} from '@/lib/social-auth'
import { appAppleSignInInput } from '@/lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST /api/app/v1/auth/apple {identityToken, authorizationCode, nonce, fullName} —
// step 2 of native Sign in with Apple on iOS. The nonce is used up first (single
// use), then the identity token is verified against the BUNDLE ID and that nonce,
// then the authorization code is exchanged server-to-Apple with the bundle ID as
// client (the refresh token is kept for revocation on account deletion), and the
// exchanged token must name the same user. Linking is the web's signInWithIdentity,
// so web and native Apple land in the same account: Apple's `sub` is team-scoped.
export const POST = appRoute(async (req) => {
  if (!appleNativeEnabled()) throw new AppApiError(503, 'apple_unavailable', 'Sign in with Apple is not available right now.')
  const body = await readJson(req, appAppleSignInInput)
  if (!(await rateLimit(`app-apple:${await clientIp()}`, 30, 60 * 1000))) throw tooManyRequests()
  if (!(await consumeAppleNonce(body.nonce))) {
    throw new AppApiError(400, 'nonce_expired', 'Sign-in took too long. Please try again.')
  }

  try {
    const identity = await verifyAppleNativeIdToken(body.identityToken, body.nonce)
    const tokens = await exchangeAppleCode(body.authorizationCode, fetch, { native: true })
    if (exchangedAppleSub(tokens.idToken) !== identity.providerAccountId) {
      throw new Error('apple native: the code and the identity token name different users')
    }
    identity.name = appleNativeName(body.fullName)
    const host = await signInWithIdentity(identity)
    if (tokens.refreshToken) {
      try {
        await storeAppleRevokeToken(identity.providerAccountId, tokens.refreshToken, tokens.clientId)
      } catch (err) {
        reportError('app-auth', 'storing the Apple refresh token failed', { err, throttle: 'apple-revoke-store' })
      }
    }
    const session = await createSession(host.id)
    await logEvent({ name: 'host_signed_in', props: { method: 'apple', client: 'app' } })
    return appJson({ session, email: host.email } satisfies AppSessionResult)
  } catch (err) {
    await logEvent({
      name: 'host_signin_failed',
      props: { method: 'apple', client: 'app', message: err instanceof Error ? err.message : String(err) },
    })
    if (err instanceof EmailLinkRequiredError) {
      throw new AppApiError(
        409,
        'email_link_required',
        'That email already has a YourParties account. Sign in with an email link to reach it.',
      )
    }
    throw new AppApiError(401, 'apple_failed', "Sign in with Apple didn't work. Please try again.")
  }
})
