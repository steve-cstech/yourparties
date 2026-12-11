import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReadySubmit } from '@/components/ReadySubmit'

// Pages whose URL carries a capability send `Referrer-Policy: no-referrer`
// (next.config.mjs). A form posted BEFORE hydration is then sent with `Origin: null`,
// which Next refuses as a forged Server Action: the person gets a 500. So these
// forms' submit button stays disabled until the page has hydrated.
describe('ReadySubmit', () => {
  const html = renderToStaticMarkup(createElement(ReadySubmit, { className: 'btn btn-primary', children: 'Confirm' }))

  it('is a disabled submit button in the server HTML', () => {
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""[^>]*>Confirm<\/button>/)
  })

  it('tells a reader with JavaScript off why the button does nothing', () => {
    expect(html).toMatch(/<noscript>.*JavaScript.*<\/noscript>/)
  })
})

describe('the capability pages that post a form use it', () => {
  for (const page of ['auth/verify/page.tsx', 'email/confirm/page.tsx', 'unsubscribe/page.tsx']) {
    it(page, () => {
      const src = readFileSync(new URL(`../../src/app/${page}`, import.meta.url), 'utf8')
      expect(src).toContain('<ReadySubmit')
      expect(src).not.toMatch(/<button[^>]*type="submit"/)
    })
  }
})
