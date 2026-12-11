import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FeedbackLink } from '@/components/FeedbackLink'

// "Tell us how it went": a plain mail link to support@ on the host dashboard and the
// recap. No form and nothing stored, so /privacy and /trust stay accurate.
describe('FeedbackLink', () => {
  for (const where of ['host', 'recap'] as const) {
    it(`(${where}) opens a mail draft to support@ with a subject`, () => {
      const html = renderToStaticMarkup(createElement(FeedbackLink, { where }))
      expect(html).toMatch(/href="mailto:support@yourparties\.com\?subject=[^"]+"/)
      expect(html).toContain('>Tell us how it went<')
    })
  }

  it('carries nothing about the party in the link (no host link, no title)', () => {
    const html = renderToStaticMarkup(createElement(FeedbackLink, { where: 'host' }))
    expect(html).not.toContain('body=')
    expect(html).not.toContain('/p/')
  })
})

describe('where it shows', () => {
  const src = (p: string) => readFileSync(new URL(`../../src/components/${p}`, import.meta.url), 'utf8')
  it("on the host dashboard's Overview tab (the one it opens on)", () => {
    const s = src('HostAdmin.tsx')
    const at = s.indexOf('<FeedbackLink where="host" />')
    expect(at).toBeGreaterThan(s.indexOf("panel('overview')"))
    expect(at).toBeLessThan(s.indexOf("panel('guests')"))
  })
  it('on the recap', () => {
    expect(src('PartyRecap.tsx')).toContain('<FeedbackLink where="recap" />')
  })
  it('not on the created page, where it would compete with sharing the invite', () => {
    const created = readFileSync(new URL('../../src/app/created/[hostToken]/page.tsx', import.meta.url), 'utf8')
    expect(created).not.toContain('FeedbackLink')
  })
})
