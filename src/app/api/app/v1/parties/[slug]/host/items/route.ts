import { hostOpRoute } from '@/lib/ops/host-route'
import * as ops from '@/lib/ops/host'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = hostOpRoute(ops.addItem, ['name', 'qty_needed', 'icon', 'per_guests'])
