import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'
import {
  createCtaHref,
  nextPartyHeading,
  recapCtaSurface,
  sharePayload,
  passOnCreateHref,
  passOnCta,
  passOnShareMessage,
} from '@/lib/pass-on-text'
import { hostDisplayName } from '@/lib/host-name'

// "Your turn next" on the web: the words the host shares, the recap's call to
// action and the next-party line. Pure, so the browser and the tests share them.

describe('hostDisplayName', () => {
  it('prefers the typed host name', () => {
    expect(hostDisplayName('Sam’s 30th', ' Jo ')).toBe('Jo')
  })
  it('falls back to the first word of the title, without its possessive', () => {
    expect(hostDisplayName('Sam’s 30th', null)).toBe('Sam')
    expect(hostDisplayName("James' 40th", '')).toBe('James')
  })
  it('is null when the first word has no letters', () => {
    expect(hostDisplayName('🎉 party', null)).toBeNull()
  })
})

describe('passOnShareMessage', () => {
  it('names the host and ends with the guest link', () => {
    expect(passOnShareMessage({ title: 'Lily’s 7th', hostName: 'Jo', url: 'https://x.test/p/abc' })).toBe(
      'Jo is passing it on — who’s hosting next? https://x.test/p/abc',
    )
  })
  it('falls back to the title’s first word, then to the party', () => {
    expect(passOnShareMessage({ title: 'Sam’s 30th', hostName: null, url: 'u' })).toBe(
      'Sam is passing it on — who’s hosting next? u',
    )
    expect(passOnShareMessage({ title: '🎉', hostName: null, url: 'u' })).toBe(
      '🎉 is being passed on — who’s hosting next? u',
    )
  })
})

describe('passOnCta (the recap’s call to action)', () => {
  it('is null unless a pickup would be honoured', () => {
    expect(passOnCta(null, 'Lily’s 7th')).toBeNull()
    expect(passOnCta(undefined, 'Lily’s 7th')).toBeNull()
    expect(passOnCta({ active: false, hostName: 'Jo' }, 'Lily’s 7th')).toBeNull()
  })
  it('names the host and asks the guest to host', () => {
    expect(passOnCta({ active: true, hostName: 'Jo' }, 'Lily’s 7th')).toEqual({
      lead: 'Jo is passing it on.',
      ask: 'Your turn to host?',
    })
  })
  it('falls back to the title’s first word, then to the party', () => {
    expect(passOnCta({ active: true, hostName: null }, 'Sam’s 30th')?.lead).toBe('Sam is passing it on.')
    expect(passOnCta({ active: true, hostName: null }, '🎉')?.lead).toBe('This party is being passed on.')
  })
})

describe('passOnCreateHref', () => {
  it('carries the slug and via=pass_on', () => {
    expect(passOnCreateHref('abc123')).toBe('/create?from=abc123&via=pass_on')
  })
  it('encodes the slug', () => {
    expect(passOnCreateHref('a b')).toBe('/create?from=a%20b&via=pass_on')
  })
})

describe('nextPartyHeading', () => {
  it('names the next host', () => {
    expect(nextPartyHeading('Sam')).toBe('Sam is hosting the next one')
  })
  it('reads without a name', () => {
    expect(nextPartyHeading(null)).toBe('The next one is on')
    expect(nextPartyHeading('  ')).toBe('The next one is on')
  })
})

// The tick box on /create is consent for the old page to show the new party's page,
// place included: the privacy page and the form must say the same.
describe('the next-party link is explained where it is agreed to', () => {
  const read = (file: string) =>
    readFileSync(fileURLToPath(new URL(`../../${file}`, import.meta.url)), 'utf8')
      .replace(/&rsquo;/g, '’')
      .replace(/&ldquo;|&rdquo;/g, '"')
      .replace(/\s+/g, ' ')

  it('the privacy page says the link shows the new page, its place included, and nobody is emailed', () => {
    const page = read('src/app/privacy/page.tsx')
    const start = page.indexOf('<h2 id="next-party">')
    expect(start).toBeGreaterThan(-1)
    const section = page.slice(start, page.indexOf('<h2', start + 1))
    expect(section).toMatch(/Show the last party’s guests where the next one is/)
    expect(section).toMatch(/including where it is\. That is what the tick box agrees to\./)
    expect(section).toMatch(/never its place, its guest list or anyone’s email address/)
    expect(section).toMatch(/No guest is ever emailed about the next party\./)
  })

  it('the create form’s tick box is ticked by default and says the place shows', () => {
    const form = read('src/components/CreatePartyForm.tsx')
    expect(form).toMatch(/name="show_on_previous" value="true" defaultChecked/)
    expect(form).toMatch(/including when and where it is/)
    expect(form).toMatch(/name="host_name" required/)
  })
})

describe('createCtaHref and recapCtaSurface (the recap’s call to action)', () => {
  const passOn = { lead: 'Jo is passing it on.', ask: 'Your turn to host?' }
  it('goes to the pickup with via=pass_on while the party is passed on', () => {
    expect(createCtaHref('abc', passOn)).toBe('/create?from=abc&via=pass_on')
    expect(recapCtaSurface(passOn)).toBe('pass_on')
  })
  it('is the ordinary remix otherwise', () => {
    expect(createCtaHref('a b', null)).toBe('/create?from=a%20b')
    expect(recapCtaSurface(null)).toBe('recap')
  })
})

describe('sharePayload (what ShareButtons sends)', () => {
  const url = 'https://x.test/p/abc'

  it('the ordinary invite: the link, the invite line, the default sheet', () => {
    const p = sharePayload({ url })
    expect(p.copyText).toBe(url)
    expect(p.sheet).toBeUndefined()
    expect(p.whatsappHref).toBe(`https://wa.me/?text=${encodeURIComponent(`You're invited! ${url}`)}`)
    expect(p.emailHref).toBe(
      `mailto:?subject=${encodeURIComponent("You're invited!")}&body=${encodeURIComponent(`You're invited! ${url}`)}`,
    )
  })

  it('the pass-on message: copied whole, sent whole, and the sheet gets its words without the link', () => {
    const message = passOnShareMessage({ title: 'Lily’s 7th', hostName: 'Jo', url })
    const p = sharePayload({ url, message })
    expect(p.copyText).toBe(message)
    expect(p.sheet).toEqual({ title: 'Who’s hosting next?', text: 'Jo is passing it on — who’s hosting next?' })
    expect(p.whatsappHref).toBe(`https://wa.me/?text=${encodeURIComponent(message)}`)
    expect(p.emailHref).toContain(`body=${encodeURIComponent(message)}`)
  })

  it('never puts the link in the sheet text, so it is not shared twice', () => {
    for (const hostName of ['Jo', null]) {
      for (const title of ['Lily’s 7th', '🎉', 'Sam’s 30th  ']) {
        const message = passOnShareMessage({ title, hostName, url })
        expect(message.endsWith(url)).toBe(true)
        expect(sharePayload({ url, message }).sheet?.text).not.toContain(url)
      }
    }
    // Even a message with trailing space or punctuation after the link.
    expect(sharePayload({ url, message: `Over to you ${url} ` }).sheet?.text).toBe('Over to you')
    expect(sharePayload({ url, message: `Over to you ${url}.` }).sheet?.text).not.toContain(url)
  })
})

// The runner has no DOM, so the call-to-action and share wiring is pinned on the
// source (like food-needs-client.test.ts): both recap CTAs (the desktop card and the
// mobile bar) must carry passOn and its surface, or a pickup from a phone would lose
// via=pass_on and become an ordinary remix; and a pass-on share must reach recordShare
// with its surface, or the funnel can't tell it from an ordinary host share.
describe('the pass-on wiring in the pages', () => {
  const src = (file: string) =>
    readFileSync(fileURLToPath(new URL(`../../${file}`, import.meta.url)), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1')
  const ctas = (code: string) => code.match(/<CreateYourOwnCta[\s\S]*?\/>/g) ?? []

  it('the recap’s mobile bar carries passOn and its surface', () => {
    const page = src('src/app/p/[slug]/page.tsx')
    const recapBar = ctas(page).filter((c) => c.includes('afterParty'))
    expect(recapBar).toHaveLength(1)
    expect(recapBar[0]).toContain('surface={recapCtaSurface(passOn)}')
    expect(recapBar[0]).toContain('passOn={passOn}')
  })

  it('the recap’s desktop card carries passOn and its surface', () => {
    const recap = src('src/components/PartyRecap.tsx')
    const cards = ctas(recap)
    expect(cards).toHaveLength(1)
    expect(cards[0]).toContain('variant="espresso"')
    expect(cards[0]).toContain('surface={recapCtaSurface(passOn)}')
    expect(cards[0]).toContain('passOn={passOn}')
  })

  it('CreateYourOwnCta links through createCtaHref, and the pass-on card comes before the ordinary one', () => {
    const cta = src('src/components/CreateYourOwnCta.tsx')
    expect(cta).toContain('const href = createCtaHref(slug, passOn)')
    const passOnCard = cta.indexOf("variant === 'espresso' && passOn")
    expect(passOnCard).toBeGreaterThan(-1)
    expect(passOnCard).toBeLessThan(cta.indexOf("variant === 'espresso')"))
  })

  it('the pass-on card promises only what every viewer gets: the bring-list, not the name', () => {
    const cta = src('src/components/CreateYourOwnCta.tsx')
    const card = cta.slice(cta.indexOf("variant === 'espresso' && passOn"), cta.indexOf("variant === 'espresso')"))
    expect(card).not.toMatch(/\bname\b/i)
    expect(card).toMatch(/bring-list/)
  })

  it('ShareButtons sends what sharePayload builds and logs a host share with its surface', () => {
    const share = src('src/components/ShareButtons.tsx')
    expect(share).toContain('sharePayload({ url, message, subject })')
    expect(share).toContain('recordShare(share.hostToken, channel, share.slug, share.surface)')
  })
})
