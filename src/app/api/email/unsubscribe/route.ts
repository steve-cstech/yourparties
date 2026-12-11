import { verifyUnsubscribeToken, suppressEmail } from '@/lib/guest-mail'

export const runtime = 'nodejs'

// The List-Unsubscribe target on every guest email.
//
// POST is RFC 8058 one-click: mail providers (Gmail, Apple Mail…) POST here with
// `List-Unsubscribe=One-Click` when the recipient presses their native unsubscribe
// button. The address and its HMAC ride in the URL, so the body is irrelevant.
// GET never writes — some clients and people open the header URL directly, and a
// prefetch must not unsubscribe anyone — it 303s to the human page with its button.

function params(req: Request): { e: string; t: string } {
  const url = new URL(req.url)
  return { e: url.searchParams.get('e') ?? '', t: url.searchParams.get('t') ?? '' }
}

export async function POST(req: Request) {
  const { e, t } = params(req)
  if (!verifyUnsubscribeToken(e, t)) return new Response('Invalid unsubscribe link', { status: 400 })
  if (!(await suppressEmail(e))) return new Response('Try again later', { status: 503 })
  return new Response('Unsubscribed', { status: 200 })
}

export async function GET(req: Request) {
  const { e, t } = params(req)
  // Same origin as every other email link, rather than whatever host the request used.
  const target = new URL('/unsubscribe', process.env.NEXT_PUBLIC_SITE_URL || req.url)
  target.searchParams.set('e', e)
  target.searchParams.set('t', t)
  return Response.redirect(target, 303)
}
