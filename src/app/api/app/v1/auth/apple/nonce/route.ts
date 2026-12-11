import type { AppAppleNonce } from '@/lib/app-api-types'
import { appJson, appRoute, AppApiError, tooManyRequests } from '@/lib/app-api'
import { mintHandoff } from '@/lib/app-auth'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { appleNativeEnabled } from '@/lib/social-auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST /api/app/v1/auth/apple/nonce — step 1 of native Sign in with Apple on iOS.
// The app passes this nonce to AppleAuthentication.signInAsync({ nonce }) unchanged;
// /auth/apple then consumes it once and checks it against the token's nonce claim.
export const POST = appRoute(async () => {
  if (!appleNativeEnabled()) throw new AppApiError(503, 'apple_unavailable', 'Sign in with Apple is not available right now.')
  // Each nonce writes a row, so it gets its own per-IP limit.
  if (!(await rateLimit(`app-nonce:${await clientIp()}`, 30, 60 * 1000))) throw tooManyRequests()
  return appJson({ nonce: await mintHandoff('apple_nonce') } satisfies AppAppleNonce)
})
