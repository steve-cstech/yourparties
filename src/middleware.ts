import { NextRequest, NextResponse } from 'next/server'
import { isGuestToken, newGuestToken, SLUG_PATTERN } from '@/lib/tokens'

// Why middleware (not the page Server Component)?
// Next.js forbids setting cookies during a Server Component render — they can
// only be set in a Server Action, Route Handler, or middleware. So the first-GET
// guest identity is minted here, on the way in to /p/[slug].
export function middleware(request: NextRequest) {
  // parts = ['', 'p', slug]  -> only the public guest view mints an identity,
  // never /p/{slug}/host/... (the matcher also excludes it).
  const parts = request.nextUrl.pathname.split('/')
  if (parts.length !== 3 || parts[1] !== 'p') {
    return NextResponse.next()
  }
  const slug = parts[2]
  // The slug becomes part of a cookie NAME. Anything outside the slug alphabet
  // (';', '=', a space, a very long string) could make the cookie writer emit a
  // cookie whose name and value the URL's author chose, so such a path gets nothing.
  if (!SLUG_PATTERN.test(slug)) {
    return NextResponse.next()
  }
  const cookieName = `yp_g_${slug}`

  // A cookie of any other shape wasn't minted by us (getGuestToken ignores it), so
  // it is replaced rather than kept.
  if (isGuestToken(request.cookies.get(cookieName)?.value)) {
    return NextResponse.next()
  }

  const token = newGuestToken()

  // Dual-write (the standard Supabase-SSR middleware pattern):
  //  - on the request  -> THIS SSR pass can read it, so "your claims" render on first paint
  //  - on the response  -> the browser persists it for future requests
  request.cookies.set(cookieName, token)
  const response = NextResponse.next({ request })
  response.cookies.set(cookieName, token, {
    httpOnly: true,       // SSR-readable, not JS-readable (not spoofable)
    // Secure only in prod: localhost / LAN-IP dogfooding is plain http, where a
    // Secure cookie would be silently dropped.
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',            // MUST be '/' so the cookie reaches /create for viral attribution
    maxAge: 60 * 60 * 24 * 365,
  })
  return response
}

export const config = {
  // Guest view only. Host (/p/{slug}/host/...), /created, and APIs are unaffected.
  matcher: ['/p/:slug'],
}
