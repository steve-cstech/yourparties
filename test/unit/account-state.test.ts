import { describe, it, expect } from 'vitest'
import { accountStateFor, type SignedInHost } from '@/lib/host-auth'

// accountStateFor is the pure mapper that decides which SaveToAccount card a
// host surface renders — pin every branch so a future kind can't slip through
// unhandled (the component fall-through is guarded to 'anon' only).
describe('accountStateFor', () => {
  const host: SignedInHost = { id: 'host-1', email: 'a@example.com' }

  it('anon: unowned party, no session', () => {
    expect(accountStateFor(null, null)).toEqual({ kind: 'anon' })
  })

  it('signed-in: unowned party, live session (can claim it in one tap)', () => {
    expect(accountStateFor(null, host)).toEqual({ kind: 'signed-in', email: host.email })
  })

  it('owned: the signed-in host owns the party', () => {
    expect(accountStateFor(host.id, host)).toEqual({ kind: 'owned', email: host.email })
  })

  it('saved-signed-out: owned, but nobody is signed in on this browser', () => {
    expect(accountStateFor(host.id, null)).toEqual({ kind: 'saved-signed-out' })
  })

  it('owned-by-other: owned by a different account than the signed-in one', () => {
    expect(accountStateFor('host-2', host)).toEqual({ kind: 'owned-by-other' })
  })
})
