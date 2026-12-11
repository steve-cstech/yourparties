import { describe, it, expect } from 'vitest'
import nextConfig from '../../next.config.mjs'

// "Party pages stay out of search engines" is a promise on /trust. The page's robots
// meta only covers HTML; this header is what covers the OG image and calendar.ics,
// which carry the title and home address too. The guest page's Event JSON-LD
// (src/lib/json-ld.ts) is only safe while this holds.
describe('X-Robots-Tag on party routes', () => {
  it('sends noindex, nofollow on every /p/* response', async () => {
    const rules = (await nextConfig.headers?.()) ?? []
    const party = rules.find((r) => r.source === '/p/:path*')
    expect(party?.headers).toContainEqual({ key: 'X-Robots-Tag', value: 'noindex, nofollow' })
  })
})
