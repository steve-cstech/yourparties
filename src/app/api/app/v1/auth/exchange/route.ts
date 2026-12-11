import type { AppSessionResult } from '@/lib/app-api-types'
import { appJson, appRoute, AppApiError, readJson, tooManyRequests } from '@/lib/app-api'
import { consumeSessionHandoff } from '@/lib/app-auth'
import { createSession } from '@/lib/host-auth'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { appExchangeInput } from '@/lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST /api/app/v1/auth/exchange {code, verifier} — swap the code the OAuth callback
// handed back (/auth/app-complete?code=…) for a session. Only 'session'
// codes, only with the verifier for the challenge they were minted for, only once.
// host_signed_in was already logged by the callback.
export const POST = appRoute(async (req) => {
  const { code, verifier } = await readJson(req, appExchangeInput)
  if (!(await rateLimit(`app-exchange:${await clientIp()}`, 30, 60 * 1000))) throw tooManyRequests()
  const host = await consumeSessionHandoff(code, verifier)
  if (!host) throw new AppApiError(400, 'code_expired', 'Sign-in took too long or was already finished. Please try again.')
  return appJson({ session: await createSession(host.id), email: host.email } satisfies AppSessionResult)
})
