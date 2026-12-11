// Seed an origin party directly (so the test browser is a pure guest, not its host).
//   node --env-file=.env.local scripts/seed-party.mjs [slug]
import { randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

const SECRET = process.env.SUPABASE_SECRET_KEY
if (!SECRET) {
  console.error('Set SUPABASE_SECRET_KEY — e.g. node --env-file=.env.local scripts/seed-party.mjs')
  process.exit(1)
}
const sb = createClient(process.env.SUPABASE_URL || 'http://127.0.0.1:54321', SECRET, {
  auth: { persistSession: false },
})

const slug = process.argv[2] || 'testpartya'
const { data: party, error } = await sb
  .from('parties')
  .insert({
    guest_slug: slug,
    host_token: randomBytes(32).toString('base64url'),
    title: "Maya's Rooftop Party",
    location_text: 'Roof terrace, 5 High St',
    vibe: 'Sunset drinks',
    headcount_est: 15,
    template_key: 'bbq',
  })
  .select('id, guest_slug')
  .single()

if (error) {
  console.error('seed failed:', error.message)
  process.exit(1)
}

const items = [
  { name: 'Burgers', qty_needed: 10, sort: 0 },
  { name: 'Buns', qty_needed: 10, sort: 1 },
  { name: 'Charcoal', qty_needed: 1, sort: 2 },
  { name: 'Drinks', qty_needed: 12, sort: 3 },
]
await sb.from('items').insert(items.map((i) => ({ ...i, party_id: party.id })))
console.log(JSON.stringify({ id: party.id, slug: party.guest_slug }))
