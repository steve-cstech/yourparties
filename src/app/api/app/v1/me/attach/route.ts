import { revalidatePath } from 'next/cache'
import type { AppAttachResult } from '@/lib/app-api-types'
import { appJson, appRoute, AppApiError, hostTokenHeader, readJson, requireBearerHost } from '@/lib/app-api'
import { attachPartyToHost } from '@/lib/host-auth'
import { verifyHostBySlug } from '@/lib/parties'
import { appAttachInput } from '@/lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST /api/app/v1/me/attach {slug} — save a host link the app holds to the
// signed-in account. Needs BOTH capabilities, like the web's saveToMyAccount: the
// bearer session and the party's link in X-Host-Token. attachPartyToHost only
// claims an unowned party, so it can never take one from another account.
export const POST = appRoute(async (req) => {
  const host = await requireBearerHost(req)
  const { slug } = await readJson(req, appAttachInput)
  const hostToken = hostTokenHeader(req)
  const party = hostToken ? await verifyHostBySlug(slug, hostToken) : null
  if (!party || !hostToken) throw new AppApiError(403, 'forbidden', "You can't manage this party.")
  if (party.owner_id === host.id) return appJson({ ok: true, alreadySaved: true } satisfies AppAttachResult)
  if (!(await attachPartyToHost(party.id, host.id))) {
    throw new AppApiError(409, 'already_owned', 'This party has already been saved to another account.')
  }
  revalidatePath(`/p/${slug}/host`)
  revalidatePath(`/p/${slug}/host/${hostToken}`)
  revalidatePath('/parties')
  return appJson({ ok: true, alreadySaved: false } satisfies AppAttachResult)
})
