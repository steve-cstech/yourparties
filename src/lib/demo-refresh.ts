import 'server-only'
import { supabaseServer } from '@/lib/supabase-server'
import { deletePartyPhotosWithFiles } from '@/lib/storage'
import { DEMO_SETS, demoOccasion, insertDemoRows, nextDemoStart } from '@/lib/demo-seed'

export type DemoRefreshResult =
  | { status: 'reset'; startsAt: string }
  | { status: 'missing' }
  | { status: 'failed'; stage: 'lookup' | 'party' | 'photos' | 'rows' | 'seed'; error: string }

/**
 * The live example's daily reset (GET /api/cron/demo). "See a live example" must
 * always open an upcoming party that looks like a real one, never a finished, empty
 * page or one full of strangers' test replies: visitors really can reply, claim and
 * add songs on it, which is the point of a live example.
 *
 * Resolves the party from `slug` and scopes every write to that id. A missing party
 * is left missing (`status: 'missing'`): if it was taken down, it stays down until
 * someone re-seeds it by hand with scripts/seed-demo.mjs.
 *
 * Order: the date first, since a stale date is the failure that matters most and it
 * lands even if a later step fails; then the wall photos (files first, as everywhere),
 * claims, songs, replies and items; then the starting set from demo-seed.ts. Not one
 * transaction: a failure part-way is reported and the next day's run starts over,
 * which is safe because every run empties before it fills.
 */
export async function refreshDemoParty(slug: string, now: Date = new Date()): Promise<DemoRefreshResult> {
  const sb = supabaseServer()
  const { data: party, error: lookupError } = await sb
    .from('parties')
    .select('id')
    .eq('guest_slug', slug)
    .maybeSingle()
  if (lookupError) return { status: 'failed', stage: 'lookup', error: lookupError.message }
  if (!party) return { status: 'missing' }
  const partyId = party.id as string

  // The occasion follows the party's own date (demoOccasion): a barbecue in summer,
  // a Christmas do in December, a housewarming otherwise.
  const start = nextDemoStart(now)
  const startsAt = start.toISOString()
  const set = DEMO_SETS[demoOccasion(start)]
  const { error: partyError } = await sb
    .from('parties')
    .update({ ...set.party, starts_at: startsAt })
    .eq('id', partyId)
  if (partyError) return { status: 'failed', stage: 'party', error: partyError.message }

  const photos = await deletePartyPhotosWithFiles(sb, partyId)
  if (!photos.ok) return { status: 'failed', stage: 'photos', error: photos.error }

  // Claims before items only to keep each delete's own rows explicit (items would
  // cascade them anyway).
  for (const table of ['claims', 'songs', 'rsvps', 'items'] as const) {
    const { error } = await sb.from(table).delete().eq('party_id', partyId)
    if (error) return { status: 'failed', stage: 'rows', error: `${table}: ${error.message}` }
  }

  const seeded = await insertDemoRows(sb, partyId, set)
  if (!seeded.ok) return { status: 'failed', stage: 'seed', error: seeded.error }

  return { status: 'reset', startsAt }
}
