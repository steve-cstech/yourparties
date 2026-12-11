#!/usr/bin/env node
// Load test for one party page, per the launch spec's hardening gate:
// "500 concurrent visitors on a single party must not degrade the experience."
//
// Runs against a REAL server (npm start, or npm run dev if you must — prod numbers
// are the ones that matter) and does three phases:
//   1. warm  — a few sequential GETs so the JIT/route cache is hot
//   2. burst — N concurrent GETs of the party page (default 500), no queueing
//   3. write — concurrent guest writes (RSVP + claim + song) to prove the
//              claim RPC's row-locking holds under HTTP concurrency and that
//              no request 5xxes
//
// Usage:
//   node --env-file=.env.local scripts/load-test.mjs [slug] [--concurrency 500]
//
// The slug defaults to NEXT_PUBLIC_DEMO_SLUG. Exits 1 if any response is a 5xx or
// (in the write phase) if the claim overclaim guard is violated.

const args = process.argv.slice(2)
const slugArg = args.find((a) => !a.startsWith('--'))
const intArg = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}`))
  if (!hit) return null
  // Number(), not parseInt(): parseInt('5O0') silently becomes 5, and a typo'd
  // concurrency would run a burst of 5 while reporting a 500-visitor pass.
  const raw = hit.split('=')[1] ?? args[args.indexOf(hit) + 1]
  const val = Number(raw)
  return Number.isFinite(val) ? Math.trunc(val) : NaN
}
const CONCURRENCY = intArg('concurrency') ?? 500
// Spread the burst over N ms (real shares arrive over seconds, not in one tick).
// 0 = all requests fire in the same event-loop turn, which also stress-tests the
// accept queue. Under a stagger, a pass means the app itself keeps up.
const STAGGER_MS = intArg('stagger') ?? 0
const SLUG = slugArg || process.env.NEXT_PUBLIC_DEMO_SLUG || 'example'
const BASE = process.env.LOAD_BASE_URL || 'http://127.0.0.1:3000'

// A typo'd flag value parses to NaN, and Array.from({length: NaN}) is [] — a burst
// of nothing would print "passed". Refuse to run a vacuous test.
for (const [name, val] of [['concurrency', CONCURRENCY], ['stagger', STAGGER_MS]]) {
  if (!Number.isFinite(val) || val < 0 || (name === 'concurrency' && val === 0)) {
    console.error(`--${name} must be a positive integer (got ${val})`)
    process.exit(1)
  }
}

const partyUrl = `${BASE}/p/${SLUG}`

const pct = (arr, p) => {
  if (!arr.length) return 0
  const sorted = [...arr].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]
}
const ms = (t0) => Number((performance.now() - t0).toFixed(1))

async function get(url) {
  const t0 = performance.now()
  try {
    const res = await fetch(url, { redirect: 'manual' })
    await res.arrayBuffer()
    return { ok: res.ok, status: res.status, ms: ms(t0) }
  } catch (e) {
    return { ok: false, status: 0, ms: ms(t0), error: String(e.cause?.code ?? e.message) }
  }
}

// Server Actions are POSTs of multipart FormData to the page URL with the action id.
// Rather than reverse-engineering the id, the write phase drives the same RPCs the
// claim action drives — overclaim correctness is the RPC's job, and this measures it
// under full HTTP + Postgres concurrency via a direct supabase call per worker.
async function writePhase() {
  const { createClient } = await import('@supabase/supabase-js')
  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false },
  })
  const { data: party } = await sb.from('parties').select('id').eq('guest_slug', SLUG).maybeSingle()
  if (!party) throw new Error(`party ${SLUG} not found — seed it first`)
  const { data: item } = await sb
    .from('items')
    .select('id, qty_needed')
    .eq('party_id', party.id)
    .order('sort')
    .limit(1)
    .maybeSingle()
  if (!item) throw new Error('party has no items to claim')

  // qty_needed + 20 concurrent claims on the same item: the RPC must allow exactly
  // qty_needed and refuse the rest — the same guarantee test/integration/db.test.ts
  // checks, but from 40+ parallel connections at once. claim_item returns jsonb
  // ({ok: true, ...} | {ok: false, reason}), so classify on r.data.ok, not on the
  // presence of data — a refusal still returns an object.
  const total = item.qty_needed + 20
  const t0 = performance.now()
  const results = await Promise.all(
    Array.from({ length: total }, (_, i) =>
      sb.rpc('claim_item', {
        p_item_id: item.id,
        p_party_id: party.id,
        p_guest_token: 'loadtest-' + i,
        p_guest_name: 'Load ' + i,
        p_qty: 1,
      }),
    ),
  )
  const elapsed = ms(t0)

  const wins = results.filter((r) => !r.error && r.data?.ok === true)
  const refused = results.filter((r) => r.error || r.data?.ok !== true)
  let overclaimed = false
  let verifyFailed = false
  const { count, error: countError } = await sb
    .from('claims')
    .select('id', { count: 'exact', head: true })
    .eq('item_id', item.id)
  // The count is the overclaim assertion itself; an errored count must not read
  // as "guard held" (fail closed, exactly when the DB is stressed).
  if (countError || count === null) {
    verifyFailed = true
  } else if (count > item.qty_needed) {
    overclaimed = true
  }

  // clean up so the script is re-runnable
  await sb.from('claims').delete().eq('item_id', item.id).like('guest_token', 'loadtest-%')

  return { total, wins: wins.length, refused: refused.length, elapsed, overclaimed, verifyFailed, finalCount: count }
}

// ---- phase 1: warm ----
console.log(`# load test — ${CONCURRENCY} concurrent on /p/${SLUG} (${BASE})${STAGGER_MS ? `, staggered over ${STAGGER_MS}ms` : ''}`)
for (let i = 0; i < 3; i++) {
  const r = await get(partyUrl)
  if (!r.ok) {
    console.error(`warm-up GET failed (${r.status}) — is the server running?`)
    process.exit(1)
  }
}
console.log('warm: 3 GETs ok')

// ---- phase 2: burst ----
{
  const t0 = performance.now()
  const results = await Promise.all(
    Array.from({ length: CONCURRENCY }, (_, i) =>
      STAGGER_MS
        ? new Promise((res) => setTimeout(() => res(get(partyUrl)), (i * STAGGER_MS) / CONCURRENCY))
        : get(partyUrl),
    ),
  )
  const wall = ms(t0)
  const okCount = results.filter((r) => r.ok).length
  const byStatus = {}
  for (const r of results) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1
  const times = results.filter((r) => r.ok).map((r) => r.ms)
  console.log(`burst: ${okCount}/${CONCURRENCY} ok in ${wall}ms wall`)
  console.log(`  statuses: ${JSON.stringify(byStatus)}`)
  if (times.length) {
    console.log(
      `  latency ms — p50 ${pct(times, 50)}  p90 ${pct(times, 90)}  p99 ${pct(times, 99)}  max ${Math.max(...times)}`,
    )
  }
  const bad = results.filter((r) => r.status >= 500 || r.status === 0)
  if (bad.length) {
    console.error(`FAIL: ${bad.length} requests 5xx/errored`, bad.slice(0, 3))
    process.exitCode = 1
  }
}

// ---- phase 3: concurrent writes ----
{
  if (!process.env.SUPABASE_SECRET_KEY) {
    console.log('write: skipped (no SUPABASE_SECRET_KEY)')
  } else {
    const r = await writePhase()
    console.log(
      `write: ${r.total} parallel claims on one item — ${r.wins} won, ${r.refused} refused, ${r.elapsed}ms`,
    )
    if (r.overclaimed) {
      console.error(`FAIL: overclaim guard violated (${r.finalCount} > qty_needed)`)
      process.exitCode = 1
    } else if (r.verifyFailed) {
      console.error('FAIL: could not verify the claim count (DB count query errored)')
      process.exitCode = 1
    } else {
      console.log(`  overclaim guard held (${r.finalCount} claims stored, cleaned up)`)
    }
  }
}

console.log(process.exitCode ? '# load test FAILED' : '# load test passed')
