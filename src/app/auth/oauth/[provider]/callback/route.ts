import { NextResponse, type NextRequest } from 'next/server'
import { constantTimeEqual } from '@/lib/parties'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { createSession } from '@/lib/host-auth'
import { SESSION_COOKIE, sessionCookieOptions } from '@/lib/host-session'
import { logEvent } from '@/lib/events'
import { appAuthCompleteUrl, mintHandoff } from '@/lib/app-auth'
import { reportError } from '@/lib/monitoring'
import {
  exchangeAppleCode,
  exchangeGoogleCode,
  OAUTH_STATE_COOKIE,
  parseAppleUser,
  safeNextPath,
  signInWithIdentity,
  EmailLinkRequiredError,
  socialProviderEnabled,
  storeAppleRevokeToken,
  verifyAppleIdToken,
  verifyGoogleIdToken,
  verifyState,
  type SocialProvider,
} from '@/lib/social-auth'

export const runtime = 'nodejs'

const MIN = 60 * 1000

// The security-critical surface (the Spotify callback's sibling). Every branch
// REDIRECTS, never renders, and every response — success or failure — clears the
// single-use state cookie, with one exception: a rate-limited response keeps it,
// so the in-flight sign-in stays retryable once the window passes. Google's
// callback arrives as a GET; Apple's arrives as a cross-site POST
// (response_mode=form_post), so the two verbs map to the two providers and
// anything else is a 404.
//
// The native app's flows (state.app set, see the start route) end differently once
// the state is verified: success mints a single-use 'session' handoff bound to the
// app's challenge and redirects to /auth/app-complete?code=… (a verified app link,
// never the custom scheme: see APP_AUTH_COMPLETE_PATH), never setting yp_session;
// errors go to /auth/app-complete?error=…. Before the
// state is read (missing, expired or forged cookie) nothing says it was the app,
// so those errors land on the web /signin inside the sheet, and the app treats the
// dismissed sheet as cancelled.
async function finish(
  req: NextRequest,
  provider: SocialProvider,
  code: string | null,
  state: string | null,
  appleUser: string | null,
): Promise<NextResponse> {
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
  // 303 See Other: after Apple's POST it forces the browser back to a GET (307
  // would re-POST the callback into the target page).
  const redirect = (path: string) => NextResponse.redirect(new URL(path, site), 303)
  // The single place the state cookie is cleared — failure and success paths
  // both go through here so their clearing attributes can never diverge.
  const clearState = (res: NextResponse) => {
    res.cookies.set(OAUTH_STATE_COOKIE, '', { path: '/', maxAge: 0 })
    return res
  }
  const back = (path: string) => clearState(redirect(path))

  if (!socialProviderEnabled(provider)) return back('/signin?error=oauth')

  // Validate the signed cookie FIRST (signature + shape + expiry + provider
  // match). No valid cookie → the flow never started here; fail closed.
  const cookieVal = req.cookies.get(OAUTH_STATE_COOKIE)?.value ?? null
  const payload = cookieVal ? verifyState(cookieVal) : null
  if (!payload || payload.provider !== provider) return back('/signin?error=oauth')

  // CSRF: the URL's state MUST equal the nonce bound in the cookie (constant-time).
  if (!state || !constantTimeEqual(state, payload.csrf)) return back('/signin?error=oauth')

  // From here the state is trusted, so an app flow's outcome goes back to the app.
  const app = payload.app ?? null
  const client = app ? { client: 'app' } : {}
  const toApp = (error: string) => NextResponse.redirect(appAuthCompleteUrl({ error }), 303)
  const failTo = (error: string) => (app ? clearState(toApp(error)) : back(`/signin?error=${error}`))

  // Consent denied / provider error → a calm retry, not a scary message.
  if (!code) return failTo('denied')

  // Throttled like confirmSignIn: the work below creates a session (a public
  // write reachable with no capability at all). Checked after state validation
  // so a broken-cookie user's budget is spent only on real flows.
  // KEEPS the state cookie (the one non-clearing branch): the limit is per-IP,
  // so a host on shared Wi-Fi can hit it through no fault of their own — the
  // cookie's own 10-minute TTL still bounds the flow, and burning it here would
  // make the in-flight sign-in unrecoverable even after the window passes.
  if (!(await rateLimit(`oauth-callback:${await clientIp()}`, 30, MIN))) {
    return app ? toApp('rate') : redirect('/signin?error=rate')
  }

  try {
    const apple = provider === 'apple' ? await exchangeAppleCode(code) : null
    const idToken = apple ? apple.idToken : await exchangeGoogleCode(code)
    // Both nonces come from the SIGNED state cookie, never from the request.
    const identity = apple
      ? await verifyAppleIdToken(idToken, payload.nonce)
      : await verifyGoogleIdToken(idToken, payload.nonce)
    if (apple) identity.name = parseAppleUser(appleUser).name

    const host = await signInWithIdentity(identity)
    // Kept for revocation on account deletion. Never blocks the sign-in: without
    // it, deletion falls back to the manual path (remove the app in Apple ID).
    if (apple?.refreshToken) {
      try {
        await storeAppleRevokeToken(identity.providerAccountId, apple.refreshToken, apple.clientId)
      } catch (err) {
        reportError('oauth', 'storing the Apple refresh token failed', { err, throttle: 'apple-revoke-store' })
      }
    }
    await logEvent({ name: 'host_signed_in', props: { method: provider, ...client } })
    if (app) {
      // The app redeems this at /api/app/v1/auth/exchange with its verifier.
      const handoff = await mintHandoff('session', { challenge: app, hostId: host.id })
      return clearState(NextResponse.redirect(appAuthCompleteUrl({ code: handoff }), 303))
    }
    const raw = await createSession(host.id)

    // Both possible targets are terminal pages (they render their states and
    // never redirect), and `next` comes from the SIGNED cookie, validated at
    // mint time — never from the callback URL.
    const out = clearState(redirect(safeNextPath(payload.next)))
    // Route handlers set cookies on the response — render can't, which is why
    // the Spotify callback does too.
    out.cookies.set(SESSION_COOKIE, raw, sessionCookieOptions())
    return out
  } catch (err) {
    await logEvent({
      name: 'host_signin_failed',
      props: { method: provider, ...client, message: err instanceof Error ? err.message : String(err) },
    })
    // Older app builds show their generic message for a code they don't know.
    if (err instanceof EmailLinkRequiredError) return failTo(err.reason === 'existing' ? 'link_email' : 'email_link_only')
    return failTo('oauth')
  }
}

// Google: top-level GET redirect back from accounts.google.com.
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ provider: string }> },
): Promise<NextResponse> {
  const { provider } = await ctx.params
  if (provider !== 'google') return new NextResponse('Not found', { status: 404 })
  const p = req.nextUrl.searchParams
  return finish(req, 'google', p.get('code'), p.get('state'), null)
}

// Apple: response_mode=form_post → appleid.apple.com POSTs code + state (+ the
// first-time `user` JSON with the name) straight at the callback URL.
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ provider: string }> },
): Promise<NextResponse> {
  const { provider } = await ctx.params
  if (provider !== 'apple') return new NextResponse('Not found', { status: 404 })
  // This endpoint is public and cross-site, so anything can POST at it: a
  // non-form body (a scanner's JSON, an empty body) must still get the
  // redirect-and-clear contract, not a 500 from formData() throwing.
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return finish(req, 'apple', null, null, null)
  }
  return finish(
    req,
    'apple',
    (form.get('code') as string | null) ?? null,
    (form.get('state') as string | null) ?? null,
    (form.get('user') as string | null) ?? null,
  )
}
