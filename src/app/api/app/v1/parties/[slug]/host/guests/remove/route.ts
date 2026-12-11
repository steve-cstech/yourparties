import { hostOpRoute } from '@/lib/ops/host-route'
import * as ops from '@/lib/ops/host'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST — remove a guest (and block them) by any one of their rows.
export const POST = hostOpRoute(ops.removeGuest, ['rsvp_id', 'claim_id', 'song_id', 'photo_id', 'vote_id'])
