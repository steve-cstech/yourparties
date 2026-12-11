import { describe, it, expect, vi } from 'vitest'

// confirmSignIn is invocable with no capability, so it carries a per-IP throttle.
// A refused call must say "too many attempts" (/signin?error=rate), not "link
// expired": the link may be perfectly good. The over-long-token branch stays
// "expired". Neither branch reaches the database, so this needs no Supabase.
//
// next/headers is a per-test client IP and next/navigation's redirect throws its
// URL: inputs and outputs of the action, nothing it decides.

const h = vi.hoisted(() => {
  class Redirect extends Error {
    constructor(public url: string) {
      super('redirect ' + url)
    }
  }
  return { jar: new Map<string, string>(), ip: '203.0.113.' + (1 + Math.floor(Math.random() * 250)), Redirect }
})

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new h.Redirect(url)
  },
}))

vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))

import { confirmSignIn } from '@/actions/account'
import { LOGIN_TOKEN_MAX_LENGTH } from '@/lib/host-auth'

async function redirectOf(token: string): Promise<string> {
  const fd = new FormData()
  fd.set('token', token)
  try {
    await confirmSignIn(fd)
  } catch (e) {
    if (e instanceof h.Redirect) return e.url
    throw e
  }
  throw new Error('confirmSignIn returned without redirecting')
}

describe('confirmSignIn rate limit', () => {
  it('says "too many attempts", not "expired", once the per-IP budget is spent', async () => {
    const tooLong = 'a'.repeat(LOGIN_TOKEN_MAX_LENGTH + 1)
    for (let i = 0; i < 30; i++) {
      expect(await redirectOf(tooLong)).toBe('/signin?error=expired')
    }
    expect(await redirectOf(tooLong)).toBe('/signin?error=rate')
  })
})
