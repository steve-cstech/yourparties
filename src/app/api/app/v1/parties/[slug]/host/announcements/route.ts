import { hostOpRoute } from '@/lib/ops/host-route'
import * as ops from '@/lib/ops/host'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// Covers postAnnouncement: an emailed update sends for up to
// ANNOUNCEMENT_SEND_BUDGET_MS (20s) plus one group in flight (announcements.ts), so
// the function's time limit is stated here rather than left to the project default.
export const maxDuration = 60

export const POST = hostOpRoute(ops.postAnnouncement, ['body', 'email_guests'])
