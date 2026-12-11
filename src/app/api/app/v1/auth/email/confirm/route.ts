import type { AppSessionResult } from '@/lib/app-api-types'
import { appJson, appRoute, AppApiError, readJson, tooManyRequests } from '@/lib/app-api'
import { consumeLoginToken, createSession } from '@/lib/host-auth'
import { logEvent } from '@/lib/events'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { appEmailConfirmInput } from '@/lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST /api/app/v1/auth/email/confirm {token, verifier} — redeem an emailed link
// with the verifier that only the asking device holds. consumeLoginToken matches
// only a token minted for that verifier's challenge, so a web link (no challenge)
// and another device's link are both refused, and a mismatch doesn't burn the token.
export const POST = appRoute(async (req) => {
  const { token, verifier } = await readJson(req, appEmailConfirmInput)
  // The web confirm's key: one budget per IP for both doors.
  if (!(await rateLimit(`signin-confirm:${await clientIp()}`, 30, 60 * 1000))) throw tooManyRequests()
  const res = await consumeLoginToken(token, { appVerifier: verifier })
  if (!res) {
    throw new AppApiError(
      400,
      'link_expired',
      'That link has expired, was already used, or was sent to a different phone. Ask for a new one.',
    )
  }
  const session = await createSession(res.host.id)
  await logEvent({ name: 'host_signed_in', props: { method: 'email', client: 'app' } })
  return appJson({ session, email: res.host.email } satisfies AppSessionResult)
})
