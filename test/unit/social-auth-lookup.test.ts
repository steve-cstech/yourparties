import { describe, expect, it, vi } from 'vitest'

// signInWithIdentity must fail closed when the identity lookup itself errors.
// Falling through would link by email: upsert a hosts row, then hit the unique
// identity on insert — a database blip turning into the wrong account. The real
// database can't be made to fail on that one select, so this file alone fakes
// the client; every other social-auth test runs against the real one.
const fake = vi.hoisted(() => ({
  upserts: 0,
  lookupError: { message: 'connection reset', code: '08006' } as { message: string; code: string } | null,
}))

vi.mock('@/lib/supabase-server', () => ({
  supabaseServer: () => ({
    from: (table: string) => {
      if (table === 'host_identities') {
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({ data: null, error: fake.lookupError }),
        }
        return q
      }
      if (table === 'hosts') {
        const q = {
          upsert: () => {
            fake.upserts++
            return q
          },
          select: () => q,
          single: async () => ({ data: { id: 'h1', email: 'a@example.com' }, error: null }),
        }
        return q
      }
      throw new Error('unexpected table ' + table)
    },
  }),
}))

import { signInWithIdentity } from '@/lib/social-auth'

describe('signInWithIdentity when the identity lookup errors', () => {
  it('throws before touching the hosts table', async () => {
    await expect(
      signInWithIdentity({
        provider: 'google',
        providerAccountId: 'g-1',
        email: 'a@example.com',
        emailVerified: true,
        mayJoinExisting: true,
        mayCreate: true,
        name: null,
      }),
    ).rejects.toThrow(/connection reset/)
    expect(fake.upserts).toBe(0)
  })
})
