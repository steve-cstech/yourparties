import type { AppOk } from '@/lib/app-api-types'
import { appJson, appRoute, bearerToken } from '@/lib/app-api'
import { deleteSession } from '@/lib/host-auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST /api/app/v1/auth/sign-out — ends this device's session (its host_sessions
// row). Idempotent: a missing, malformed, unknown or expired session is already
// signed out. The phone's push registration goes with the session (host_devices.
// session_id cascades, 0033), so nothing more is needed here.
export const POST = appRoute(async (req) => {
  let raw: string | null = null
  try {
    raw = bearerToken(req)
  } catch {
    // Malformed: there is no session to end.
  }
  if (raw) await deleteSession(raw)
  return appJson({ ok: true } satisfies AppOk)
})
