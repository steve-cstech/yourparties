import { hostOpRoute } from '@/lib/ops/host-route'
import * as ops from '@/lib/ops/host'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST — set the date back to null and reopen the vote.
export const POST = hostOpRoute(ops.reopenDateVote, [])
