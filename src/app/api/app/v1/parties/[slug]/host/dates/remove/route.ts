import { hostOpRoute } from '@/lib/ops/host-route'
import * as ops from '@/lib/ops/host'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST — take a date off the list; its votes go with it.
export const POST = hostOpRoute(ops.removeDateOption, ['option_id'])
