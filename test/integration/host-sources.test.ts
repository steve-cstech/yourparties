// /admin's "Where new hosts came from": the admin_host_sources() RPC (0044) over the
// last 30 days of party_created events, through getHostSources.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
import { getHostSources } from '@/lib/metrics'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const PUB = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = () => Math.random().toString(36).slice(2, 10)

let sb: SupabaseClient
const made: string[] = []

async function created(props: Record<string, unknown>, daysAgo = 0) {
  const partyId = randomUUID()
  made.push(partyId)
  const { error } = await sb.from('events').insert({
    name: 'party_created',
    party_id: partyId,
    props,
    created_at: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
  })
  if (error) throw new Error(error.message)
}

const count = (rows: { source: string; parties: number }[], source: string) =>
  rows.find((r) => r.source === source)?.parties ?? 0

// Other test files create parties at the same time (vitest runs files in parallel),
// so exact counts are asserted only on tags this run made up; the shared rows ('app',
// 'direct', …) are only checked to have grown.
dbDescribe('admin_host_sources', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  afterAll(async () => {
    if (made.length) await sb.from('events').delete().eq('name', 'party_created').in('party_id', made)
  })

  it('counts the last 30 days of new parties by where their host came from', async () => {
    const t = (name: string) => `zz-${name}-${rnd()}.example`
    const [tag, old, viaApp, viaAgent, viaRemix, viaDemo] = ['tag', 'old', 'app', 'agent', 'remix', 'demo'].map(t)
    const before = (await getHostSources())!
    await created({ ref: tag })
    await created({ ref: tag })
    await created({ ref: old }, 31)
    // The built-in rows come before a ref, so a ref never pulls these out of them.
    await created({ source: 'app', ref: viaApp })
    await created({ source: 'agent', ref: viaAgent })
    await created({ remix_of: randomUUID(), from_demo: false, ref: viaRemix })
    // A remix of the demo is a fresh host, not one who came from a party.
    await created({ remix_of: randomUUID(), from_demo: true, ref: viaDemo })
    await created({})

    const after = (await getHostSources())!
    expect(count(after, tag)).toBe(2)
    expect(count(after, old)).toBe(0)
    expect(count(after, viaApp)).toBe(0)
    expect(count(after, viaAgent)).toBe(0)
    expect(count(after, viaRemix)).toBe(0)
    expect(count(after, viaDemo)).toBe(1)
    for (const shared of ['app', 'assistant', 'from a party', 'direct']) {
      expect(count(after, shared)).toBeGreaterThan(count(before, shared))
    }
    // Most first.
    const n = after.map((r) => r.parties)
    expect(n).toEqual([...n].sort((a, b) => b - a))
  })
  it('cannot be run with the publishable key', async () => {
    const anon = createClient(URL, PUB as string, { auth: { persistSession: false } })
    expect((await anon.rpc('admin_host_sources')).error).toBeTruthy()
  })
})
