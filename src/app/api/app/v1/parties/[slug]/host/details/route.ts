import { hostOpRoute } from '@/lib/ops/host-route'
import * as ops from '@/lib/ops/host'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = hostOpRoute(ops.editDetails, ['title', 'host_name', 'starts_at', 'time_zone', 'location_text', 'headcount_est', 'vibe'])
