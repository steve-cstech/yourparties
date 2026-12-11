// Vercel Web Analytics (cookieless visitor counts) is on the landing page only: never
// the root layout, a party page, a host page or /create. Speed Insights (cookieless load
// timings) is on the landing page and /create only, and sends no address but those two,
// query string cut. /privacy and /trust say so.
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(p) ? [p] : []
  })
}

describe('landing-page analytics', () => {
  it('only the landing page loads Vercel Web Analytics', () => {
    const users = files('src').filter((f) => /from '@vercel\/analytics/.test(readFileSync(f, 'utf8')))
    expect(users).toEqual(['src/app/page.tsx'])
    expect(readFileSync('src/app/page.tsx', 'utf8')).toMatch(/<Analytics \/>/)
  })

  it('only the landing page and /create load Speed Insights, and no other page\'s address is sent', () => {
    const users = files('src').filter((f) => /from '@vercel\/speed-insights/.test(readFileSync(f, 'utf8')))
    expect(users).toEqual(['src/components/PageSpeed.tsx'])
    const pages = files('src').filter((f) => /from '@\/components\/PageSpeed'/.test(readFileSync(f, 'utf8')))
    expect(pages.sort()).toEqual(['src/app/create/page.tsx', 'src/app/page.tsx'])
    // The script outlives the page that loaded it, and the pages a new host lands on next
    // carry the host link in their path: every event goes through speedEventFor
    // (speed-event.test.ts). softNavs stays ON (its default): if it were switched off,
    // the collector would label a metric with the address at send time, not the page it
    // measured.
    const pageSpeed = readFileSync('src/components/PageSpeed.tsx', 'utf8')
    expect(pageSpeed).toMatch(/<SpeedInsights beforeSend=\{speedEventFor\} \/>/)
    const privacy = readFileSync('src/app/privacy/page.tsx', 'utf8')
    expect(privacy).toContain('Vercel Speed Insights')
  })

  it('the privacy page says what the home page counts and that we note where a host came from', () => {
    const privacy = readFileSync('src/app/privacy/page.tsx', 'utf8')
    expect(privacy).toContain('Vercel Web Analytics')
    expect(privacy).toMatch(/country, browser and device type/)
    expect(privacy).toMatch(/website or campaign link you came from/)
  })
})
