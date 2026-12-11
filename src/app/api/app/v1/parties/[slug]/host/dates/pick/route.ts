import { hostOpRoute } from '@/lib/ops/host-route'
import * as ops from '@/lib/ops/host'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST — fix the party's date from one option (only while none is set).
export const POST = hostOpRoute(ops.pickDate, ['option_id'])
