// Baseline readout for the first-real-users stage: every party created since the
// cutoff (the moment the first seeding ask was sent), with what its guests did.
// Read-only. Prints no names, emails or tokens: the private seed log matches parties
// to people.
//
//   node --env-file=.env.local scripts/real-parties.mjs --since 2026-11-27T09:00:00Z [--exclude slug,slug] [--json] [--remote]
//
// The demo party (NEXT_PUBLIC_DEMO_SLUG) is always left out. Refuses a SUPABASE_URL
// that isn't this machine unless --remote is passed (it reads live guest data).
//
// Conversions are listed with NO 30-day window (unlike admin_metrics and
// analytics-sql.md), with the days from the converting guest's first view. They are a
// floor, not an exact count.
import { createClient } from '@supabase/supabase-js'
import { parseArgs, isLocalUrl, summarise } from './real-parties-core.mjs'

let args
try {
  args = parseArgs(process.argv.slice(2))
} catch (err) {
  console.error(err.message)
  console.error('usage: node --env-file=.env.local scripts/real-parties.mjs --since <date> [--exclude slug,slug] [--json] [--remote]')
  process.exit(1)
}

const SECRET = process.env.SUPABASE_SECRET_KEY
const URL_ = process.env.SUPABASE_URL || 'http://127.0.0.1:54321'
if (!SECRET) {
  console.error('Set SUPABASE_SECRET_KEY, e.g. node --env-file=.env.local scripts/real-parties.mjs --since <date>')
  process.exit(1)
}
if (!isLocalUrl(URL_) && !args.remote) {
  console.error(`refusing to read ${new URL(URL_).host}: that is not this machine. Add --remote if you mean it.`)
  process.exit(1)
}
const sb = createClient(URL_, SECRET, { auth: { persistSession: false } })

const PAGE = 1000 // PostgREST returns at most 1,000 rows per read
const CHUNK = 100 // party ids per `in (...)` filter, to keep URLs short
const GUEST_EVENTS = [
  'guest_viewed',
  'guest_rsvped',
  'guest_claimed',
  'song_added',
  'date_voted',
  'cta_clicked',
  'recap_viewed',
  'link_shared',
]

async function all(build) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    rows.push(...data)
    if (data.length < PAGE) return rows
  }
}

async function chunked(ids, build) {
  const rows = []
  for (let i = 0; i < ids.length; i += CHUNK) rows.push(...(await all(() => build(ids.slice(i, i + CHUNK)))))
  return rows
}

const excluded = new Set([process.env.NEXT_PUBLIC_DEMO_SLUG, ...args.exclude].filter(Boolean))
const parties = (
  await all(() =>
    sb
      .from('parties')
      .select('id, guest_slug, created_at, pass_on_at, origin_party_id')
      .gte('created_at', args.since)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
  )
).filter((p) => !excluded.has(p.guest_slug))
const ids = parties.map((p) => p.id)
const EVENT_COLS = 'name, party_id, guest_token, origin_party_id, props, created_at'
const byTime = (q) => q.order('created_at', { ascending: true }).order('id', { ascending: true })

const [created, events, conversions] = await Promise.all([
  chunked(ids, (c) => byTime(sb.from('events').select(EVENT_COLS).eq('name', 'party_created').in('party_id', c))),
  chunked(ids, (c) => byTime(sb.from('events').select(EVENT_COLS).in('name', GUEST_EVENTS).in('party_id', c))),
  chunked(ids, (c) =>
    byTime(sb.from('events').select(EVENT_COLS).eq('name', 'guest_to_host_converted').in('origin_party_id', c)),
  ),
])

const { rows, totals } = summarise({ parties, created, events, conversions })

if (args.json) {
  console.log(JSON.stringify({ since: args.since, excluded: [...excluded], rows, totals }, null, 2))
  process.exit(0)
}

const date = (iso) => iso.slice(0, 10)
const replies = (r) => `${r.yes} yes / ${r.maybe} maybe / ${r.no} no`
console.log(`Parties created since ${args.since} (excluding: ${[...excluded].join(', ') || 'none'})\n`)
if (!rows.length) console.log('  none yet\n')
for (const r of rows) {
  const tags = [
    `ref ${r.ref ?? '-'}`,
    r.signedIn ? 'signed in' : 'not signed in',
    r.source !== 'web' ? `from ${r.source}` : null,
    r.childOf ? `credited to ${r.childOf}` : null,
  ].filter(Boolean)
  const surfaces = Object.entries(r.clickedBySurface).map(([s, n]) => `${s} ${n}`).join(', ')
  console.log(`${r.slug}  created ${date(r.created)}  (${tags.join(', ')})`)
  console.log(`  guests who viewed     ${r.viewers}`)
  console.log(`  replies               ${replies(r.replies)}`)
  console.log(`  claimed / songs / voted  ${r.claimed} / ${r.songs} / ${r.voted}`)
  console.log(`  clicked make-your-own ${r.clicked}${surfaces ? `  (${surfaces})` : ''}`)
  console.log(`  recap viewers         ${r.recapViewers}`)
  console.log(`  Pass it on            ${r.passOnOn ? 'on' : 'off'}, shared ${r.passOnShared}x`)
  console.log(
    `  parties made by guests ${r.children.length}` +
      (r.children.length ? `  (days from first view: ${r.children.map((c) => c.days ?? '?').join(', ')})` : ''),
  )
  console.log('')
}
console.log(
  `TOTAL  ${totals.parties} parties · ${totals.viewers} guests viewed · ${replies(totals.replies)} · ` +
    `${totals.claimed} claimed · ${totals.songs} added songs · ${totals.voted} voted · ` +
    `${totals.clicked} clicked make-your-own · ${totals.recapViewers} saw a recap · ` +
    `Pass it on shared at ${totals.passOnShared} · ${totals.children} parties made by guests`,
)
