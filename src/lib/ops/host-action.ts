import 'server-only'
import { hostGuard } from '../parties'
import { getSignedInHost } from '../host-session'
import { formObject } from '../validation'
import { revalidateHost, type HostOp } from './host'
import type { ActionResult } from '../types'

/**
 * The Server Action adapter for a host op: hostGuard (the host link in the form, or
 * the owner's session cookie), then the op on the form's fields, then a refresh of
 * the guest page and both dashboards. The app's routes are the other adapter
 * (appHostGuard and a JSON body). Not a 'use server' module, so this is never
 * POST-able on its own.
 */
export async function runHostAction(fd: FormData, op: HostOp): Promise<ActionResult> {
  const g = await hostGuard(fd)
  if (!g.ok) return g
  const res = await op(
    { partyId: g.partyId, slug: g.slug, hostToken: g.hostToken, signedInHost: getSignedInHost },
    formObject(fd),
  )
  if (res.ok) revalidateHost(g.slug, g.hostToken)
  return res
}
