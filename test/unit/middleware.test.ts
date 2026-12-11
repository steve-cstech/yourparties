import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'
import { middleware } from '@/middleware'
import { GUEST_TOKEN_PATTERN, newGuestToken } from '@/lib/tokens'

// The first-GET guest identity. The slug becomes part of the cookie's NAME, so a
// path outside the slug alphabet must mint nothing: otherwise a doctored link can
// make the cookie writer emit a cookie whose name and value its author chose, and
// the victim's later actions are stored under an identity the attacker holds.

const run = (path: string, cookie?: string) => {
  const req = new NextRequest(`http://localhost:3000${path}`, cookie ? { headers: { cookie } } : undefined)
  return middleware(req)
}
const setCookies = (res: Response) => res.headers.getSetCookie()

describe('middleware', () => {
  it('mints a 32-hex guest token on a real party link', () => {
    const cookies = setCookies(run('/p/abcde23456'))
    expect(cookies).toHaveLength(1)
    const m = cookies[0].match(/^yp_g_abcde23456=([^;]+);/)
    expect(m?.[1]).toMatch(GUEST_TOKEN_PATTERN)
    expect(cookies[0]).toMatch(/HttpOnly/i)
    expect(cookies[0]).toMatch(/Path=\//)
  })

  it.each([
    ['a cookie separator', '/p/x;yp_g_victim=attacker'],
    ['an equals sign', '/p/victim=0123456789abcdef0123456789abcdef'],
    ['percent-encoded separators', '/p/x%3Byp_g_victim%3Dattacker'],
    ['a space', '/p/x%20y'],
    ['an over-long slug', '/p/' + 'a'.repeat(41)],
  ])('sets no cookie for a path with %s', (_label, path) => {
    expect(setCookies(run(path))).toEqual([])
  })

  it('keeps a token it minted', () => {
    const token = newGuestToken()
    expect(setCookies(run('/p/abcde23456', `yp_g_abcde23456=${token}`))).toEqual([])
  })

  it('replaces a planted cookie of any other shape with a fresh token', () => {
    const cookies = setCookies(run('/p/abcde23456', 'yp_g_abcde23456=attacker-chosen'))
    expect(cookies).toHaveLength(1)
    const value = cookies[0].match(/^yp_g_abcde23456=([^;]+);/)?.[1]
    expect(value).toMatch(GUEST_TOKEN_PATTERN)
    expect(value).not.toBe('attacker-chosen')
  })
})
