// Seed the permanent "live example" party linked from the landing page.
//   node --env-file=.env.local scripts/seed-demo.mjs [slug]
//
// Creates the party (title, place, ~two weeks out) and fills it from the one
// starting set in src/lib/demo-seed.ts: a claimed bring-list, replies and a starter
// playlist. From then on the daily cron (GET /api/cron/demo, vercel.json) keeps it
// upcoming and puts the starting set back each day.
//
// If a party with the slug already exists this does nothing: to reset it now, call
// the cron route (locally: `curl http://localhost:3000/api/cron/demo` with
// `npm run dev` running). Run it again after a takedown to bring the example back.
//
// After seeding, set NEXT_PUBLIC_DEMO_SLUG to the printed slug so the landing page
// links to it, recordView excludes it from the funnel, and the daily reset finds it.
import { randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
// Plain node strips the types; demo-seed.ts keeps no runtime imports for this.
import { DEMO_SETS, demoOccasion, insertDemoRows, nextDemoStart } from '../src/lib/demo-seed.ts'

const SECRET = process.env.SUPABASE_SECRET_KEY
if (!SECRET) {
  console.error('Set SUPABASE_SECRET_KEY — e.g. node --env-file=.env.local scripts/seed-demo.mjs')
  process.exit(1)
}
const sb = createClient(process.env.SUPABASE_URL || 'http://127.0.0.1:54321', SECRET, {
  auth: { persistSession: false },
})

const slug = process.argv[2] || 'example'

const { data: existing, error: lookupError } = await sb.from('parties').select('id').eq('guest_slug', slug).maybeSingle()
if (lookupError) {
  console.error('lookup failed:', lookupError.message)
  process.exit(1)
}
if (existing) {
  console.log(`A party with slug "${slug}" already exists (${existing.id}). Nothing changed.`)
  console.log('The daily cron resets it; to reset it now, call /api/cron/demo.')
  process.exit(0)
}

const start = nextDemoStart(new Date())
const set = DEMO_SETS[demoOccasion(start)]

const { data: party, error } = await sb
  .from('parties')
  .insert({
    guest_slug: slug,
    host_token: randomBytes(32).toString('base64url'),
    ...set.party,
    starts_at: start.toISOString(),
  })
  .select('id, guest_slug')
  .single()

if (error) {
  console.error('seed failed:', error.message)
  process.exit(1)
}

const seeded = await insertDemoRows(sb, party.id, set)
if (!seeded.ok) {
  console.error('seed failed:', seeded.error)
  process.exit(1)
}

console.log(JSON.stringify({ id: party.id, slug: party.guest_slug }))
console.log(`\nSet NEXT_PUBLIC_DEMO_SLUG=${party.guest_slug}`)
