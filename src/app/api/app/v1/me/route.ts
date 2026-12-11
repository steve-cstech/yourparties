import type { AppDeleteResult, AppMe } from '@/lib/app-api-types'
import { appJson, appRoute, AppApiError, readJson, requireBearerHost } from '@/lib/app-api'
import { listOwnedParties } from '@/lib/host-auth'
import { deleteAccount } from '@/lib/host-account'
import { appDeleteAccountInput } from '@/lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// A big account's purge runs several storage round trips per party (as /account/delete).
export const maxDuration = 60

// GET /api/app/v1/me — the signed-in account and the parties it owns. Fetched by the
// session's own host id, never a client-supplied one; listOwnedParties never selects
// host_token.
export const GET = appRoute(async (req) => {
  const host = await requireBearerHost(req)
  return appJson({ email: host.email, parties: await listOwnedParties(host.id) } satisfies AppMe)
})

// DELETE /api/app/v1/me {confirm: 'DELETE'} — delete the account and every party it
// owns (App Review 5.1.1(v)), through the same deleteAccount as /account/delete:
// the session must be under 10 minutes old, and the account's sessions go first,
// so after a failure the user signs in again to retry.
export const DELETE = appRoute(async (req) => {
  const host = await requireBearerHost(req)
  await readJson(req, appDeleteAccountInput)
  const res = await deleteAccount(host)
  if (!res.ok) {
    if (res.reason === 'reauth') {
      throw new AppApiError(403, 'reauth', 'For your security, sign in again, then delete your account within 10 minutes.')
    }
    throw new AppApiError(
      500,
      'delete_failed',
      "We couldn't finish deleting your account, and you've been signed out. Sign in again to try again.",
    )
  }
  return appJson({ ok: true, partiesDeleted: res.partiesDeleted, appleManual: res.appleManual } satisfies AppDeleteResult)
})
