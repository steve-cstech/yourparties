import type { AppOk } from '@/lib/app-api-types'
import { appJson, appRoute, AppApiError, readJson, tooManyRequests } from '@/lib/app-api'
import { createLoginToken, normaliseEmail } from '@/lib/host-auth'
import { sendEmail, signInEmail } from '@/lib/email'
import { signInEmailRefusal, signInRefusalMessage, signInRetryAfterSeconds } from '@/lib/signin-limits'
import { appEmailRequestInput } from '@/lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST /api/app/v1/auth/email/request {email, challenge} — email a sign-in link
// bound to this device's challenge. The link opens /auth/app-verify, which the app
// claims as a universal / app link; the web page there is the fallback.
export const POST = appRoute(async (req) => {
  const body = await readJson(req, appEmailRequestInput)
  const email = normaliseEmail(body.email)
  // The web form's budget, so the two doors share one cap (signin-limits.ts), and its
  // wording: these limits clear hourly or daily, so the app's stock "wait a minute"
  // would send the host back to spend another of their network's five.
  const refusal = await signInEmailRefusal(email)
  if (refusal) throw tooManyRequests(signInRetryAfterSeconds(refusal), signInRefusalMessage(refusal))
  const raw = await createLoginToken(email, null, body.challenge)
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
  const link = `${site}/auth/app-verify?token=${encodeURIComponent(raw)}`
  if (!(await sendEmail({ ...signInEmail(link, false, { forApp: true }), to: email }))) {
    throw new AppApiError(502, 'email_failed', "We couldn't send the email just now. Please try again.")
  }
  return appJson({ ok: true } satisfies AppOk)
})
