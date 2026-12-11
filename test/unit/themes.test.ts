import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ESPRESSO, OCCASION_COLOURS } from '@/lib/themes'

// WCAG relative luminance + contrast ratio (no deps — pure math from the spec).
function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const css = readFileSync(fileURLToPath(new URL('../../src/app/globals.css', import.meta.url)), 'utf8')
const root = css.slice(css.indexOf(':root {'), css.indexOf('\n}', css.indexOf(':root {')))
// A colour token's value from :root, so the tests check what the page really paints.
function rootVar(name: string): string {
  const m = root.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i'))
  if (!m) throw new Error(`${name} is not a hex colour on :root`)
  return m[1]
}

const BG = '#f2ede7' // --bg
const WHITE = '#ffffff' // --card
const PAPER = '#f7f3ee' // --paper

describe('invitation colours', () => {
  it('invite ink stays legible on the dark gradient (AA, 4.5:1)', () => {
    expect(contrast(ESPRESSO.ink, ESPRESSO.bgFrom)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(ESPRESSO.ink, ESPRESSO.bgTo)).toBeGreaterThanOrEqual(4.5)
  })

  it('the cover band and invitation card use the OG card gradient', () => {
    const gradient = `linear-gradient(135deg, ${ESPRESSO.bgFrom}, ${ESPRESSO.bgTo})`
    for (const selector of ['\n.cover {', '\n.invite__media {']) {
      const at = css.indexOf(selector)
      expect(at, selector).toBeGreaterThan(-1)
      expect(css.slice(at, css.indexOf('}', at)), selector).toContain(gradient)
    }
  })

  it('app muted text and tomato accent meet AA (4.5:1) on the page and card surfaces', () => {
    for (const fg of [rootVar('--muted'), rootVar('--pop'), rootVar('--go')]) {
      expect(contrast(fg, BG)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(fg, WHITE)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('accent ink meets AA (4.5:1) on white, oatmeal and the accent band', () => {
    const ink = rootVar('--accent-ink')
    expect(contrast(ink, WHITE)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(ink, BG)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(ink, rootVar('--accent-band'))).toBeGreaterThanOrEqual(4.5)
  })

  // 4.5:1, not the 3:1 an icon needs: avatar initials are text on the same pairs.
  it('icon-tile glyphs and avatar initials meet AA (4.5:1)', () => {
    expect(contrast(rootVar('--accent-on'), rootVar('--accent-mid'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(rootVar('--accent-ink'), rootVar('--accent-tint'))).toBeGreaterThanOrEqual(4.5)
  })

  // WCAG 1.4.11: a control's edge must hold 3:1 against whatever it sits on.
  it('control boundaries (--line-ui) hold 3:1 on white, --bg and --paper', () => {
    expect(rootVar('--paper')).toBe(PAPER)
    for (const surface of [WHITE, BG, PAPER]) {
      expect(contrast(rootVar('--line-ui'), surface), surface).toBeGreaterThanOrEqual(3)
    }
  })

  it('placeholder text (--muted-2) meets AA (4.5:1) on white inputs and the page', () => {
    expect(contrast(rootVar('--muted-2'), WHITE)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(rootVar('--muted-2'), BG)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('occasion colours', () => {
  // The rule for an occasion (".occ--bbq { … }"), or the base ".occ { … }" that
  // 'none' and 'custom' fall back to.
  function occRule(key: string): string {
    const sel = key === 'none' || key === 'custom' ? '\n.occ {' : `\n.occ--${key} {`
    const at = css.indexOf(sel)
    if (at < 0) return ''
    return css.slice(at, css.indexOf('}', at))
  }

  it('the page’s cover bands carry the same values as the OG card', () => {
    for (const [key, c] of Object.entries(OCCASION_COLOURS)) {
      const rule = occRule(key)
      expect(rule, key).toContain(`--occ-a: ${c.a};`)
      expect(rule, key).toContain(`--occ-deep: ${c.deep};`)
      expect(rule, key).toContain(`--occ-motif: ${c.motif};`)
    }
  })

  it('the date tile’s month strip and the OG card’s Going pill carry white text (AA, 4.5:1)', () => {
    for (const [key, c] of Object.entries(OCCASION_COLOURS)) {
      expect(contrast(WHITE, c.deep), key).toBeGreaterThanOrEqual(4.5)
    }
  })
})
