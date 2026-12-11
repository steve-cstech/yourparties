// Inspect a party + its funnel events by slug. Used to assert attribution / THE LOOP.
//   node --env-file=.env.local scripts/inspect.mjs <slug>
import { createClient } from '@supabase/supabase-js'

const SECRET = process.env.SUPABASE_SECRET_KEY
if (!SECRET) {
  console.error('Set SUPABASE_SECRET_KEY — e.g. node --env-file=.env.local scripts/inspect.mjs <slug>')
  process.exit(1)
}
const sb = createClient(process.env.SUPABASE_URL || 'http://127.0.0.1:54321', SECRET, {
  auth: { persistSession: false },
})

const slug = process.argv[2]
if (!slug) {
  console.error('usage: node scripts/inspect.mjs <slug>')
  process.exit(1)
}

const { data: party } = await sb.from('parties').select('*').eq('guest_slug', slug).maybeSingle()
if (!party) {
  console.error('no party with slug', slug)
  process.exit(1)
}

const { data: events } = await sb
  .from('events')
  .select('name, party_id, guest_token, origin_party_id, props, created_at')
  .or(`party_id.eq.${party.id},origin_party_id.eq.${party.id}`)
  .order('created_at', { ascending: true })

let originSlug = null
if (party.origin_party_id) {
  const { data: o } = await sb.from('parties').select('guest_slug').eq('id', party.origin_party_id).maybeSingle()
  originSlug = o?.guest_slug ?? null
}

console.log(
  JSON.stringify(
    {
      party: {
        id: party.id,
        slug: party.guest_slug,
        title: party.title,
        payment_url: party.payment_url,
        origin_party_id: party.origin_party_id,
        origin_party_slug: originSlug,
        origin_guest_token: party.origin_guest_token,
      },
      events: (events ?? []).map((e) => ({
        name: e.name,
        guest_token: e.guest_token ? e.guest_token.slice(0, 8) + '…' : null,
        origin_party_id: e.origin_party_id,
        props: e.props,
      })),
    },
    null,
    2,
  ),
)
