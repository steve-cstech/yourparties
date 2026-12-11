import { clientIp, rateLimit } from '@/lib/rate-limit'
import { readCapped } from '@/lib/read-capped'
import { reportError } from '@/lib/monitoring'
import { appleNotificationAudiences, applyAppleNotification, verifyAppleNotification } from '@/lib/social-auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_BYTES = 16 * 1024

/**
 * POST /api/apple/notifications — Sign in with Apple server-to-server notifications
 * (Apple TN3194), registered on the primary App ID. The body is {"payload": "<JWT>"},
 * signed with Apple's id_token keys; verifyAppleNotification pins iss and aud.
 *
 *  - consent-revoked (the user stopped using Apple ID with us): sign that account
 *    out everywhere but keep the identity, so signing in with Apple again comes
 *    back to the same account (signOutAppleIdentity).
 *  - account-delete (they deleted their Apple ID): sign out everywhere and unlink
 *    the identity (unlinkAppleIdentity).
 *    Either way the YourParties account and its parties stay; they can still sign
 *    in by email.
 *  - email-disabled / email-enabled: logged only.
 *
 * Idempotent, and an unknown sub is a 200 with no effect. A database failure is a
 * 500 so Apple retries. Not under /api/app: Apple, not the app, calls it.
 */
export async function POST(req: Request) {
  if (!appleNotificationAudiences().length) return new Response('Not found', { status: 404 })
  if (!(await rateLimit(`apple-notify:${await clientIp()}`, 60, 60 * 1000))) {
    return new Response('Too many requests', { status: 429, headers: { 'Retry-After': '60' } })
  }
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BYTES) return new Response('Too large', { status: 413 })
  const raw = await readCapped(req, MAX_BYTES)
  if (raw === null) return new Response('Too large', { status: 413 })

  let event
  try {
    const body = JSON.parse(raw) as { payload?: unknown }
    if (typeof body?.payload !== 'string') throw new Error('no payload')
    event = await verifyAppleNotification(body.payload)
  } catch {
    return new Response('Bad request', { status: 400 })
  }
  if (!event) return new Response(null, { status: 200 })

  if (event.type === 'email-disabled' || event.type === 'email-enabled') {
    console.info('[apple-notify] %s', event.type)
    return new Response(null, { status: 200 })
  }
  try {
    await applyAppleNotification({ type: event.type, sub: event.sub })
  } catch (err) {
    reportError('apple-notify', `${event.type} failed`, { err })
    return new Response('Try again', { status: 500 })
  }
  return new Response(null, { status: 200 })
}
