import { describe, it, expect } from 'vitest'
import type { Metadata } from 'next'
import robots from '@/app/robots'
import sitemap from '@/app/sitemap'
import { siteUrl } from '@/lib/site-url'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { metadata as homeMeta } from '@/app/page'
import { metadata as createMeta } from '@/app/create/page'
import { metadata as trustMeta } from '@/app/trust/page'
import { metadata as assistantsMeta } from '@/app/assistants/page'
import { metadata as supportMeta } from '@/app/support/page'
import { metadata as privacyMeta } from '@/app/privacy/page'
import { metadata as termsMeta } from '@/app/terms/page'

// The root layout can't be imported here (next/font), so its text is read instead.
const layoutSrc = readFileSync(join(__dirname, '../../src/app/layout.tsx'), 'utf8')
const layoutDescription = /description: '([^']+)'/.exec(layoutSrc)?.[1]

// The public pages search engines should find. Party pages are never here: they are
// noindex (a promise on /trust), and robots.txt must not block them either, or a
// crawler could never read that noindex and might list a linked party's bare URL.
const PUBLIC_PAGES: [string, Metadata][] = [
  ['/', homeMeta],
  ['/create', createMeta],
  ['/trust', trustMeta],
  ['/assistants', assistantsMeta],
  ['/support', supportMeta],
  ['/privacy', privacyMeta],
  ['/terms', termsMeta],
]

describe('robots.txt', () => {
  const r = robots()
  const rules = [r.rules].flat()
  const disallowed = rules.flatMap((rule) => [rule.disallow ?? []].flat())

  it('points crawlers at the sitemap on the site origin', () => {
    expect(r.sitemap).toBe(`${siteUrl()}/sitemap.xml`)
  })

  it('keeps crawlers out of the behind-the-scenes routes', () => {
    for (const path of ['/api/', '/auth/', '/admin', '/account/', '/email/', '/created/']) {
      expect(disallowed).toContain(path)
    }
  })

  it('never blocks party pages, so their noindex stays readable', () => {
    for (const path of disallowed) expect('/p/x'.startsWith(path)).toBe(false)
  })

  it('never blocks app links', () => {
    for (const path of disallowed) expect('/.well-known/assetlinks.json'.startsWith(path)).toBe(false)
  })
})

describe('sitemap.xml', () => {
  const urls = sitemap().map((e) => e.url)

  it('lists exactly the public pages, absolute on the site origin', () => {
    expect(urls.sort()).toEqual(PUBLIC_PAGES.map(([p]) => `${siteUrl()}${p === '/' ? '' : p}`).sort())
  })

  it('lists no party page', () => {
    for (const url of urls) expect(url).not.toContain('/p/')
  })
})

describe('public page metadata', () => {
  it.each(PUBLIC_PAGES)('%s names itself as the canonical address', (path, meta) => {
    expect(meta.alternates?.canonical).toBe(path)
  })

  it.each(PUBLIC_PAGES)('%s has its own description', (_path, meta) => {
    expect(meta.description).toBeTruthy()
    expect(layoutDescription).toBeTruthy()
    expect(meta.description).not.toBe(layoutDescription)
  })

  it('the layout sets no canonical, which every page would inherit', () => {
    expect(layoutSrc).not.toMatch(/alternates|canonical/)
  })
})
