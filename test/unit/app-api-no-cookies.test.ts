import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The app API reads capabilities from headers only (src/lib/app-api.ts). A cookie
// would be an ambient credential: any website could make the phone's browser send it
// cross-site. So nothing under src/app/api/app/**, nor the two app modules, may read
// a cookie or call a cookie-reading helper. Reads the source, like item-icon.test.ts.
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const APP_API_DIR = join(ROOT, 'src/app/api/app')
const APP_MODULES = ['src/lib/app-api.ts', 'src/lib/app-auth.ts', 'src/lib/ops/host-route.ts'].map((f) => join(ROOT, f))

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesUnder(path) : /\.tsx?$/.test(name) ? [path] : []
  })
}

// Comments may say "cookie"; code may not.
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

// Cookie readers and the cookie adapters of the shared rules.
const FORBIDDEN: [string, RegExp][] = [
  ['the cookies() helper', /\bcookies\b/],
  ['getSignedInHost', /\bgetSignedInHost\b/],
  ['getSessionCookie', /\bgetSessionCookie\b/],
  ['getHostCookie', /\bgetHostCookie\b/],
  ['getGuestToken', /\bgetGuestToken\b/],
  ['getGuestName', /\bgetGuestName\b/],
  ['hostGuard (the cookie adapter)', /\bhostGuard\b/],
  ['countsAsGuestFunnel (the cookie adapter)', /\bcountsAsGuestFunnel\b/],
  ['isOriginHost (the cookie adapter)', /\bisOriginHost\b/],
  ['the host-session module', /['"]@?\/?[\w./]*host-session['"]/],
  ['the identity module', /['"]@?\/?[\w./]*identity['"]/],
]

export function cookieUses(src: string): string[] {
  const code = stripComments(src)
  return FORBIDDEN.filter(([, re]) => re.test(code)).map(([name]) => name)
}

describe('the app API never reads a cookie', () => {
  const files = [...filesUnder(APP_API_DIR), ...APP_MODULES]

  it('finds the route files', () => {
    expect(files.filter((f) => f.endsWith('route.ts')).length).toBeGreaterThanOrEqual(8)
  })

  for (const file of files) {
    it(file.slice(ROOT.length), () => {
      expect(cookieUses(readFileSync(file, 'utf8'))).toEqual([])
    })
  }

  it('the check catches each kind of cookie use, and ignores comments', () => {
    expect(cookieUses("import { cookies } from 'next/headers'")).toEqual(['the cookies() helper'])
    expect(cookieUses('const c = req.cookies.get("yp_session")')).toEqual(['the cookies() helper'])
    expect(cookieUses("import { getSignedInHost } from '@/lib/host-session'")).toEqual([
      'getSignedInHost',
      'the host-session module',
    ])
    expect(cookieUses('await hostGuard(fd)')).toEqual(['hostGuard (the cookie adapter)'])
    expect(cookieUses("import { SECURE } from '@/lib/identity'")).toEqual(['the identity module'])
    expect(cookieUses('// no cookies here\n/* nor cookies */ const ok = 1')).toEqual([])
  })
})
