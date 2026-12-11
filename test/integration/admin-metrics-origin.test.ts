import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Runs against the real local Supabase; self-skips without the secret key.
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient
const made: string[] = []

/** A party as insertParty makes one: the row, plus its permanent party_created event. */
async function party(originId: string | null): Promise<string> {
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: 'am' + rnd(8), host_token: 'h' + rnd(24), title: 'Metrics chain', origin_party_id: originId })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  made.push(data.id as string)
  const ev = await sb
    .from('events')
    .insert({ name: 'party_created', party_id: data.id, origin_party_id: originId, props: { is_origin_conversion: !!originId } })
  if (ev.error) throw new Error(ev.error.message)
  return data.id as string
}

const metrics = async () => {
  const { data, error } = await sb.rpc('admin_metrics')
  if (error) throw new Error(error.message)
  return data as { second_gen: number; k_factor: number }
}

dbDescribe('admin_metrics: growth numbers survive a deleted origin (0047)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  afterAll(async () => {
    if (!made.length) return
    await sb.from('events').delete().in('party_id', made)
    await sb.from('parties').delete().in('id', made)
  })

  it('keeps counting a party as spread from its origin after the origin is deleted', async () => {
    // seeded → guest's party → its guest's party → and one more.
    const a = await party(null)
    const b = await party(a)
    const c = await party(b)
    await party(c)
    const before = await metrics()

    // Deleting b nulls c's parties.origin_party_id (ON DELETE SET NULL). Read from the
    // row, c would become "seeded" and c's child would stop being second-generation.
    const { error } = await sb.from('parties').delete().eq('id', b)
    expect(error).toBeNull()
    const { data: row } = await sb.from('parties').select('origin_party_id').eq('id', c).single()
    expect(row!.origin_party_id).toBeNull()

    const after = await metrics()
    // c (parent b had an origin) and d (parent c had one) both still count; b itself
    // is gone, so it no longer does.
    expect(after.second_gen).toBe(before.second_gen)
  })
})
