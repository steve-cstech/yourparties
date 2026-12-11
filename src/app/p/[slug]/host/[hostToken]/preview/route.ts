import { NextResponse, type NextRequest } from 'next/server'
import { hostCookieName, hostCookieOptions } from '@/lib/identity'
import { verifyHostBySlug } from '@/lib/parties'

// "See what guests see", from the app's share screen. The app holds the host link but
// the phone's browser has no host cookie, so opening /p/<slug> straight away would log
// the host's own look as a guest view (the funnel's denominator). This drops the host
// cookie first, on the redirect response (render can't set cookies), then shows the
// guest page — which renders nothing host-specific, so the host sees exactly what a
// guest does, and recordView and the guest actions leave the host out.
//
// It covers the browser it was opened in: on iOS that is the app's in-app Safari
// view, whose cookies Safari doesn't share, so the host's later taps in Safari still
// count (the known gap for app-only hosts).
//
// The address carries the host link: it sits under /p/:slug/host/:path*, which sends
// no-referrer (next.config.mjs), and the app opens it only through openOnWeb, which
// keeps it in a browser. The phones' host-link patterns match it too, so should it
// reach the app another way, the app treats it as the host link it carries. A wrong
// link is a 404 that sets nothing.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string; hostToken: string }> },
): Promise<NextResponse> {
  const { slug, hostToken } = await params
  const party = await verifyHostBySlug(slug, hostToken)
  if (!party) return new NextResponse('Not found', { status: 404 })

  // 303: the browser follows with a plain GET of the guest page. On the host the
  // request came in on, where the cookie lands, never another configured one.
  const res = NextResponse.redirect(new URL(`/p/${party.guest_slug}`, req.nextUrl), 303)
  res.cookies.set(hostCookieName(party.id), hostToken, hostCookieOptions())
  return res
}
