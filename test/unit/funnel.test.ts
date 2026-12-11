import { describe, it, expect } from 'vitest'
import { countsAsGuestFunnel, guestFunnelCounts } from '@/lib/funnel'
import { isOriginHostFor } from '@/lib/parties'
import { DEMO_SLUG } from '@/lib/demo'

describe('countsAsGuestFunnel', () => {
  it('excludes the demo party', async () => {
    if (!DEMO_SLUG) return // no demo configured → nothing to exclude
    expect(await countsAsGuestFunnel(DEMO_SLUG, 'any-party-id')).toBe(false)
  })

  it('counts a real party for a non-host visitor', async () => {
    expect(await countsAsGuestFunnel('not-the-demo-' + Date.now(), 'any-party-id')).toBe(true)
  })
})

// The rule behind both adapters: the host cookie on the web, a verified host link in
// the app's X-Host-Token header. A hold that drops a visitor from the guest funnel
// (the denominator) must also make them the origin's host for conversions (the
// numerator), or a host's own remix would be credited from a view that was never
// counted. isOriginHostFor is allowed to exclude MORE (the signed-in owner).
describe('guestFunnelCounts and isOriginHostFor agree on the host', () => {
  const origin = { id: 'party-1', owner_id: 'host-1' }
  const owner = { id: 'host-1', email: 'owner@example.com' }
  const stranger = { id: 'host-2', email: 'someone@example.com' }
  const slug = 'not-the-demo-' + Date.now()

  it('excludes a holder of the host capability from the guest funnel', () => {
    expect(guestFunnelCounts(slug, true)).toBe(false)
    expect(guestFunnelCounts(slug, false)).toBe(true)
  })

  it('treats every visitor the funnel excludes as the origin host', () => {
    for (const holds of [true, false]) {
      for (const signedIn of [null, owner, stranger]) {
        if (!guestFunnelCounts(slug, holds)) expect(isOriginHostFor(origin, signedIn, holds)).toBe(true)
      }
    }
  })

  it('also counts the signed-in owner as the origin host, and nobody else', () => {
    expect(isOriginHostFor(origin, owner, false)).toBe(true)
    expect(isOriginHostFor(origin, stranger, false)).toBe(false)
    expect(isOriginHostFor({ id: 'party-2', owner_id: null }, stranger, false)).toBe(false)
  })
})
