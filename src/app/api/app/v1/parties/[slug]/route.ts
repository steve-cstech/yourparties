import { hostOpRoute } from '@/lib/ops/host-route'
import * as ops from '@/lib/ops/host'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// DELETE /parties/[slug]: erase the party and its files (events stay, by design).
export const DELETE = hostOpRoute(ops.deleteParty, [], { revalidate: 'guest' })
