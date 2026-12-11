import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Which sign-in pool an address draws on (src/lib/signin-limits.ts): the lookup
// against the real hosts table, plus one failing lookup through the fault injector.
vi.mock('@/lib/supabase-server', () => import('../helpers/faulty-server-mock'))

import { disarm, faults } from '../helpers/faulty-client'
import { hasAccount } from '@/lib/signin-limits'
import { normaliseEmail } from '@/lib/host-auth'

// Runs against the real local Supabase; self-skips without the secret key.
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = () => Math.random().toString(36).slice(2, 12)

let sb: SupabaseClient

dbDescribe('sign-in pools: does the address have an account?', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET!, { auth: { persistSession: false } })
  })
  afterEach(disarm)

  it("finds an account by its normalised address, and not an address that hasn't one", async () => {
    const email = normaliseEmail(`Pool-${rnd()}@Example.com`)
    expect(await hasAccount(email)).toBe(false)
    const { data, error } = await sb.from('hosts').insert({ email }).select('id').single()
    expect(error).toBeNull()
    try {
      expect(await hasAccount(email)).toBe(true)
    } finally {
      await sb.from('hosts').delete().eq('id', data!.id)
    }
  })

  it('a failed lookup counts as no account (the smaller pool), never as one', async () => {
    const email = `pool-${rnd()}@example.com`
    const { data, error } = await sb.from('hosts').insert({ email }).select('id').single()
    expect(error).toBeNull()
    try {
      faults.table = 'hosts'
      expect(await hasAccount(email)).toBe(false)
    } finally {
      disarm()
      await sb.from('hosts').delete().eq('id', data!.id)
    }
  })
})
