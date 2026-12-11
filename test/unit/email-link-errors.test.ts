import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

// The "email me a sign-in link" forms (/signin and "save this party to your email") call
// a Server Action from a transition. If the call never gets a proper answer (connection
// dropped, or the browser check on /signin has expired and the firewall answers with its
// own page) the call throws; uncaught, with no error boundary in src/app outside
// /p/[slug], the whole page became Next's "This page couldn't load" screen. The form must show a message instead.
describe('useEmailLink', () => {
  const src = readFileSync(new URL('../../src/components/use-email-link.ts', import.meta.url), 'utf8')

  it('catches a call that throws and puts a message in the form', () => {
    const call = src.indexOf('await requestSignIn(')
    const tryAt = src.lastIndexOf('try {', call)
    const catchAt = src.indexOf('} catch', call)
    expect(call).toBeGreaterThan(0)
    expect(tryAt).toBeGreaterThan(0)
    expect(catchAt).toBeGreaterThan(call)
    expect(src.slice(catchAt)).toMatch(/setError\(/)
  })

  it('says what to do next, inbox first: the email may have gone even though the answer was lost', () => {
    expect(src).toContain('That may not have gone through. Check your inbox, and if nothing arrives, reload the page and try again.')
  })
})
