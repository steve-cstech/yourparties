import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { hostSource, normalizeSource, sourceLinkHref, withSource } from '@/lib/host-source'
import { CreatePartyForm } from '@/components/CreatePartyForm'

const OWN = 'www.yourparties.com'

describe('hostSource', () => {
  it('prefers the campaign tag over the referring site', () => {
    expect(hostSource('?utm_source=Instagram', 'https://www.google.com/', OWN)).toBe('instagram')
  })
  it('uses the referring site, without www, when there is no tag', () => {
    expect(hostSource('', 'https://www.google.com/search?q=x', OWN)).toBe('google.com')
  })
  it('never counts our own site as a source', () => {
    expect(hostSource('', 'https://www.yourparties.com/trust', OWN)).toBeNull()
    expect(hostSource('', 'https://yourparties.com/', 'localhost:3000')).toBeNull()
    expect(hostSource('', 'http://localhost:3000/trust', 'localhost:3000')).toBeNull()
  })
  it('never counts a sign-in provider sending a host back to us', () => {
    expect(hostSource('', 'https://appleid.apple.com/', OWN)).toBeNull()
    expect(hostSource('', 'https://accounts.google.com/', OWN)).toBeNull()
  })
  it('is null with no tag and no usable referrer', () => {
    expect(hostSource('', '', 'x')).toBeNull()
    expect(hostSource('', 'not a url', 'x')).toBeNull()
  })
  it('reads a source carried in the link (?ref=), as on the live example after the landing page', () => {
    expect(hostSource('?ref=instagram', 'https://www.yourparties.com/', OWN)).toBe('instagram')
    expect(hostSource('?utm_source=tiktok&ref=instagram', '', OWN)).toBe('tiktok')
  })
  it('falls back to the referrer when the tag is junk', () => {
    expect(hostSource('?utm_source=%3Cscript%3E', 'https://t.co/abc', OWN)).toBe('t.co')
  })
})

describe('normalizeSource', () => {
  it('lower-cases and turns spaces and underscores into dashes', () => {
    expect(normalizeSource('Instagram Story')).toBe('instagram-story')
    expect(normalizeSource(' news_letter ')).toBe('news-letter')
  })
  it('drops anything outside the allowed shape', () => {
    expect(normalizeSource('<script>')).toBeNull()
    expect(normalizeSource('a'.repeat(41))).toBeNull()
    expect(normalizeSource('')).toBeNull()
    expect(normalizeSource(undefined)).toBeNull()
    expect(normalizeSource(null)).toBeNull()
  })
  it('refuses the words /admin uses for its own rows, so a campaign never merges with them', () => {
    for (const w of ['app', 'assistant', 'direct', 'from-a-party', 'Direct']) expect(normalizeSource(w)).toBeNull()
  })
  it('keeps a 40-character source', () => {
    expect(normalizeSource('a'.repeat(40))).toBe('a'.repeat(40))
  })
})

describe('withSource', () => {
  it('adds the source to a link, keeping what is already there', () => {
    expect(withSource('/create', 'google.com')).toBe('/create?ref=google.com')
    expect(withSource('/create?from=abc', 'google.com')).toBe('/create?from=abc&ref=google.com')
    expect(withSource('/p/demo#bring', 'x')).toBe('/p/demo?ref=x#bring')
  })
  it('replaces a source already on the link, and leaves the link alone without one', () => {
    expect(withSource('/create?ref=old', 'new')).toBe('/create?ref=new')
    expect(withSource('/create?from=abc', null)).toBe('/create?from=abc')
  })
})

describe('sourceLinkHref', () => {
  it('rewrites links to /create and to the live example, nothing else', () => {
    expect(sourceLinkHref('/create', 'x', '/p/demo')).toBe('/create?ref=x')
    expect(sourceLinkHref('/create?ref=x', 'x', '/p/demo')).toBe('/create?ref=x')
    expect(sourceLinkHref('/p/demo', 'x', '/p/demo')).toBe('/p/demo?ref=x')
    expect(sourceLinkHref('/p/demo', 'x', null)).toBeNull()
    expect(sourceLinkHref('/parties', 'x', '/p/demo')).toBeNull()
    expect(sourceLinkHref('/creates', 'x', '/p/demo')).toBeNull()
    expect(sourceLinkHref('https://example.com/create', 'x', '/p/demo')).toBeNull()
    expect(sourceLinkHref(null, 'x', '/p/demo')).toBeNull()
  })
})

describe('carrying the source to the form', () => {
  it('the landing page renders the link rewriter', () => {
    expect(readFileSync('src/app/page.tsx', 'utf8')).toMatch(/<CreateLinkSource demoPath=\{exampleHref\} \/>/)
  })
  it('the create form posts a source it was given as a hidden ref field', () => {
    const html = renderToString(createElement(CreatePartyForm, { cameFrom: 'google.com' }))
    expect(html).toMatch(/<input type="hidden" name="ref" value="google.com"\/>/)
  })
  it('the live example\'s "create your own" carries the source in its own address on to /create', () => {
    expect(readFileSync('src/components/CreateYourOwnCta.tsx', 'utf8')).toMatch(/withSource\(href, hostSource\(window\.location\.search, '', window\.location\.host\)\)/)
  })
  it('the create page hands the URL\'s ref to the form', () => {
    expect(readFileSync('src/app/create/page.tsx', 'utf8')).toMatch(/cameFrom=\{normalizeSource\(sp\.ref\)\}/)
  })
})
