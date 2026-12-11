import { describe, it, expect, vi, beforeEach } from 'vitest'

// The per-address sign-in limits count by INBOX, not by spelling (signin-limits.ts).
// In its own file: the in-memory limiter is per test file, and signin-limits.test.ts
// spends both daily pools, which would refuse these requests first.
const h = vi.hoisted(() => ({ jar: new Map<string, string>(), ip: '198.51.100.1' }))
vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))

import { signInEmailRefusalFor, SIGNIN_PER_ADDRESS_HOUR } from '@/lib/signin-limits'

// Addresses with an account: the larger pool, so only the per-address limits are in play.
const ACCOUNT = async () => true

let n = 0
let ipN = 1
const freshIp = () => {
  const i = ipN++
  return (h.ip = `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`)
}

describe('one inbox, however its address is spelt', () => {
  beforeEach(() => {
    freshIp()
  })

  it('+tags, Gmail dots and googlemail.com share the per-address allowance', async () => {
    const id = ++n
    const spellings = (i: number) =>
      [`host${id}+${i}@gmail.com`, `h.o.s.t${id}@gmail.com`, `Host${id}@GoogleMail.com`, `ho.st${id}+x${i}@gmail.com`][i % 4]
    // Each from its own network, so only the per-address ceiling can be what refuses.
    for (let i = 0; i < SIGNIN_PER_ADDRESS_HOUR; i++) {
      freshIp()
      expect(await signInEmailRefusalFor(spellings(i), ACCOUNT), spellings(i)).toBeNull()
    }
    freshIp()
    expect(await signInEmailRefusalFor(`host${id}+another@gmail.com`, ACCOUNT)).toBe('hour')
    freshIp()
    expect(await signInEmailRefusalFor(`host${id}@gmail.com`, ACCOUNT)).toBe('hour')
  })

  it('a different inbox is not affected', async () => {
    const id = ++n
    for (let i = 0; i < SIGNIN_PER_ADDRESS_HOUR; i++) {
      freshIp()
      await signInEmailRefusalFor(`full${id}+${i}@gmail.com`, ACCOUNT)
    }
    freshIp()
    expect(await signInEmailRefusalFor(`full${id}+more@gmail.com`, ACCOUNT)).toBe('hour')
    expect(await signInEmailRefusalFor(`other${id}@gmail.com`, ACCOUNT)).toBeNull()
    // A +tag only folds within one domain: the same name elsewhere is another person.
    expect(await signInEmailRefusalFor(`full${id}@example.com`, ACCOUNT)).toBeNull()
  })
})
