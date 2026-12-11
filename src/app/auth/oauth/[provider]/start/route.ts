import { NextResponse, type NextRequest } from 'next/server'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { newOauthNonce } from '@/lib/tokens'
import { SECURE } from '@/lib/identity'
import { appAuthCompleteUrl, isAppSecret } from '@/lib/app-auth'
import {
  appleAuthorizeUrl,
  googleAuthorizeUrl,
  isSocialProvider,
  OAUTH_STATE_COOKIE,
  OAUTH_STATE_TTL_SECONDS,
  safeNextPath,
  signState,
  socialProviderEnabled,
} from '@/lib/social-auth'

export const runtime = 'nodejs'

const HOUR = 60 * 60 * 1000

// GET /auth/oauth/google/start | /auth/oauth/apple/start
// The /signin buttons are plain anchors to these URLs — no client JS anywhere in
// the social sign-in flow. Mints the signed single-use state cookie, then hands
// off to the provider's authorize endpoint.
//
// The native app opens the same URL with ?app=<challenge> in an auth session
// (Google everywhere, Apple on Android). The challenge rides in the signed state,
// and the callback hands a code bound to it back to /auth/app-complete (a verified
// app link) instead of setting the web session. Errors here go there too.
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ provider: string }> },
): Promise<NextResponse> {
  const { provider } = await ctx.params
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
  const appParam = req.nextUrl.searchParams.get('app')
  const back = (path: string, error: string | null = null) =>
    NextResponse.redirect(appParam !== null ? appAuthCompleteUrl({ error: error ?? 'oauth' }) : new URL(path, site), 303)

  if (appParam !== null && !isAppSecret(appParam)) return back('/signin', 'oauth')
  if (!isSocialProvider(provider)) return back('/signin', 'oauth')
  if (!socialProviderEnabled(provider)) return back('/signin?error=oauth', 'oauth')

  // The callback this flow ends in creates a session — a public write — so the
  // entry point gets the same per-IP throttle as every other one.
  if (!(await rateLimit(`oauth-start:${await clientIp()}`, 20, HOUR))) {
    return back('/signin?error=rate', 'rate')
  }

  const csrf = newOauthNonce()
  // Both providers echo the OIDC nonce inside the returned id_token, where the
  // verifier checks it against this signed state — a replay binding on top of
  // the CSRF state and the direct TLS exchange.
  const nonce = newOauthNonce()
  const next = safeNextPath(req.nextUrl.searchParams.get('next'))

  const state = signState({
    provider,
    csrf,
    nonce,
    next,
    exp: Date.now() + OAUTH_STATE_TTL_SECONDS * 1000,
    ...(appParam !== null ? { app: appParam } : {}),
  })
  const target =
    provider === 'google' ? googleAuthorizeUrl(csrf, nonce) : appleAuthorizeUrl(csrf, nonce)

  const res = NextResponse.redirect(target, 303)
  res.cookies.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    // Apple's leg is ALWAYS SameSite=None + Secure: its callback is a cross-site
    // POST (form_post), where Lax cookies are not sent. Secure is no loss —
    // Apple only accepts https return URLs anyway. Google's callback is a
    // top-level GET redirect, so Lax works and is the stronger default there
    // (SECURE only in production, matching identity.ts).
    secure: provider === 'apple' ? true : SECURE,
    sameSite: provider === 'apple' ? 'none' : 'lax',
    path: '/',
    maxAge: OAUTH_STATE_TTL_SECONDS,
  })
  return res
}
