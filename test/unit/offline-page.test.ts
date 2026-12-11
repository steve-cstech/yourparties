import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// The service worker serves the cached offline page at the address that failed
// (a party's own link). "Try again" must reload that address, not go to /, and the
// page must recover by itself when the connection returns, with no app JavaScript.
const root = join(__dirname, '../..')
const page = readFileSync(join(root, 'src/app/offline/page.tsx'), 'utf8')
const sw = readFileSync(join(root, 'public/sw.js'), 'utf8')

describe('offline page', () => {
  it('"Try again" reloads the current address with a plain anchor', () => {
    expect(page).toMatch(/<a\s+id="offline-retry"\s+className="btn[^"]*"\s+href=""/)
    expect(page).not.toMatch(/from 'next\/link'/)
    expect(page).not.toMatch(/href="\/"/)
  })

  it('reloads itself when the connection returns', () => {
    expect(page).toMatch(/addEventListener\('online'.*location\.reload\(\)/)
  })

  it('opened at /offline itself, "Try again" and the reconnect go home', () => {
    expect(page).toMatch(/location\.pathname==='\/offline'/)
    expect(page).toMatch(/getElementById\('offline-retry'\).*setAttribute\('href','\/'\)/)
    expect(page).toMatch(/if\(home\)location\.href='\/'/)
    // The rewritten href differs from the server's: no hydration warning for it.
    expect(page).toMatch(/id="offline-retry"[^>]*suppressHydrationWarning/)
  })

  it('ships under a new cache name, so installed workers fetch it again', () => {
    expect(sw).toMatch(/const CACHE_NAME = 'yp-offline-v2'/)
  })
})
