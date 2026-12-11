import { hostOpRoute } from '@/lib/ops/host-route'
import * as ops from '@/lib/ops/host'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = hostOpRoute(ops.reassignClaim, ['claim_id', 'guest_name'])
