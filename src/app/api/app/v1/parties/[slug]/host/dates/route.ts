import { hostOpRoute } from '@/lib/ops/host-route'
import * as ops from '@/lib/ops/host'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST — offer one more date to vote on ("Find the date").
export const POST = hostOpRoute(ops.addDateOption, ['starts_at'])
