import 'server-only'
import { revalidatePath } from 'next/cache'
import { AppApiError, appHostGuard, appJson, appRoute, bearerHost, readJson } from '../app-api'
import type { AppOk } from '../app-api-types'
import { appHostFields, jsonFields } from '../validation'
import { revalidateHost, type HostCtx, type HostOp } from './host'

export type SlugCtx = { params: Promise<{ slug: string }> }

/** The ops' context for the app: the capability's server-derived ids, the bearer as the signed-in host. */
export function hostCtx(req: Request, g: { partyId: string; slug: string; hostToken: string }): HostCtx {
  return { partyId: g.partyId, slug: g.slug, hostToken: g.hostToken, signedInHost: () => bearerHost(req) }
}

/** The tail every host route shares: a refused op is a 400, then the pages refresh. */
export function finishHostOp(
  g: { slug: string; hostToken: string },
  res: { ok: boolean; error?: string; notice?: string },
  revalidate: 'host' | 'guest' = 'host',
) {
  if (!res.ok) throw new AppApiError(400, 'rejected', res.error ?? 'Rejected.')
  if (revalidate === 'guest') revalidatePath(`/p/${g.slug}`)
  else revalidateHost(g.slug, g.hostToken)
  return appJson((res.notice ? { ok: true, notice: res.notice } : { ok: true }) satisfies AppOk)
}

/**
 * The app's route adapter over a host op (runHostAction is the web's): appHostGuard,
 * then the op on the JSON body's fields, then a refresh of the pages. `keys` are the
 * body fields the op reads (an unknown key is a 400); with none, the body isn't read.
 * 'guest' refreshes only the guest page, for an op that deletes the party.
 */
export function hostOpRoute(op: HostOp, keys: readonly string[], opts: { revalidate?: 'host' | 'guest' } = {}) {
  return appRoute(async (req: Request, ctx: SlugCtx) => {
    const { slug } = await ctx.params
    const g = await appHostGuard(req, slug)
    const fields = keys.length ? jsonFields(await readJson(req, appHostFields(keys))) : {}
    const res = await op(hostCtx(req, g), fields)
    return finishHostOp(g, res, opts.revalidate)
  })
}
