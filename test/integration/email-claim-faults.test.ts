import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// email_sends claim bookkeeping when the database fails: a failed release turns a
// deferred email into a lost one, so it must be reported. The client is the
// real one behind the fault injector (test/helpers/faulty-client.ts).
vi.mock('@/lib/supabase-server', () => import('../helpers/faulty-server-mock'))

import { disarm, faults } from '../helpers/faulty-client'
import { releaseClaim } from '@/lib/guest-mail'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

dbDescribe('email_sends claims under a failed query', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  afterEach(() => disarm())

  it('releaseClaim reports a failed delete', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      faults.table = 'email_sends'
      await releaseClaim('11111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111')
      expect(quiet.mock.calls.some((c) => c[1] === 'guest-mail' && /release/.test(c[2]))).toBe(true)
    } finally {
      quiet.mockRestore()
    }
  })
})
