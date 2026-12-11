import { describe, expect, it } from 'vitest'
import { hasClass, parseRules, readGlobalsCss } from '../css-rules'

// Feedback belongs on the press, and it is instant: every tappable surface has
// an :active rule that switches its transitions off (so the press shows on the
// first frame) — the base transition then eases the release.
const TAPPABLE = [
  // tier A: scale + tint
  '.btn', '.seg__opt', '.stepper__btn', '.chip', '.tile', '.icon-pick__cell', '.icon-pick__trigger',
  '.photo-grid__del', '.host-photos__x',
  // tier B: background tint on wide surfaces
  '.host-tabs__tab', '.host-rail__item', '.menu__item', '.menu__btn', '.needlist__row',
  '.party-row--link', '.step', '.mock__claim', '.mock__rsvp-opt', '.segfilter__opt', '.setrow__toggle', '.setrow__static', '.rsvp-food__opt',
  '.datevote__opt',
  // tier C: opacity on text-like controls
  '.link-btn', '.install__x', '.host-photos__ban', '.back', '.cal-link', '.hero__more', '.nav__cta',
  '.nav__button', '.host-tabbar__item', '.apps__badge',
  // the switch: the knob stretches
  '.switch',
]

const css = readGlobalsCss()
const rules = parseRules(css)

describe('press states in globals.css', () => {
  for (const cls of TAPPABLE) {
    it(`${cls} responds instantly on press`, () => {
      const press = rules.filter((r) => r.selectors.some((s) => hasClass(s, cls) && s.includes(':active')))
      expect(press.length, `no :active rule names ${cls}`).toBeGreaterThan(0)
      expect(
        press.some((r) => /transition-duration:\s*0s/.test(r.body)),
        `${cls}'s :active rule must set transition-duration: 0s`,
      ).toBe(true)
    })
  }

  it('the .btn press comes after the hover lifts, so it wins while hovered', () => {
    const lastHover = Math.max(
      ...rules.filter((r) => r.selectors.some((s) => /\.btn-(primary|ghost|light):hover/.test(s))).map((r) => r.index),
    )
    const press = rules.filter((r) => r.selectors.includes('.btn:not(:disabled):active'))
    expect(press.length).toBeGreaterThan(0)
    expect(Math.min(...press.map((r) => r.index))).toBeGreaterThan(lastHover)
  })

  it('replaces the browser tap highlight (only safe because every control has its own press state)', () => {
    expect(css).toMatch(/-webkit-tap-highlight-color:\s*transparent/)
  })

  it('keeps scaling motion behind prefers-reduced-motion: no-preference', () => {
    const scaled = rules.filter((r) => r.selectors.some((s) => s.includes(':active')) && /transform:\s*scale/.test(r.body))
    expect(scaled.length).toBeGreaterThan(0)
    for (const r of scaled) {
      expect(r.ancestors.some((a) => /prefers-reduced-motion:\s*no-preference/.test(a)), r.selectors.join(', ')).toBe(true)
    }
  })
})

// A busy control that may hold focus is aria-disabled, not disabled (disabled
// drops focus to <body>): it must still look disabled and not respond to a
// hover or press. Strings are blanked by parseRules, so match the attribute name.
describe('aria-disabled controls in globals.css', () => {
  const ARIA_OFF = '[aria-disabled='
  const looksDisabled = (sel: (s: string) => boolean) =>
    rules.some((r) => r.selectors.some((s) => sel(s) && s.includes(ARIA_OFF)) && /opacity:\s*0\.5/.test(r.body))

  for (const cls of ['.stepper__btn', '.link-btn', '.photo-grid__del', '.btn', '.host-photos__x', '.host-photos__ban', '.datevote__opt']) {
    it(`${cls}[aria-disabled] looks disabled`, () => {
      expect(looksDisabled((s) => hasClass(s, cls))).toBe(true)
    })
  }

  // A busy icon-picker trigger keeps focus (a pick hands it back in the same
  // commit that marks the row busy), so it dims on aria-disabled.
  it('.icon-pick__trigger[aria-disabled] looks disabled', () => {
    expect(
      rules.some((r) => r.selectors.some((s) => hasClass(s, '.icon-pick__trigger') && s.includes(ARIA_OFF)) && /opacity:\s*0\.6/.test(r.body)),
    ).toBe(true)
  })

  it('the edit row dims its aria-disabled controls', () => {
    expect(looksDisabled((s) => s.startsWith('.item-edit '))).toBe(true)
  })

  // The filled and outline buttons' hover (brighten, tint, lift) skips a busy one too.
  for (const cls of ['.btn-primary', '.btn-ghost']) {
    it(`${cls} hover rules skip aria-disabled`, () => {
      const hovers = rules.flatMap((r) => r.selectors.filter((s) => hasClass(s, cls) && s.includes(':hover')))
      expect(hovers.length).toBeGreaterThan(0)
      for (const s of hovers) expect(s, s).toContain(`:where(:not(:disabled):not(${ARIA_OFF}`) // no added specificity: a press still wins
    })
  }

  for (const cls of ['.stepper__btn', '.link-btn', '.photo-grid__del', '.icon-pick__trigger', '.host-photos__x', '.host-photos__ban']) {
    it(`${cls} hover and press rules skip aria-disabled`, () => {
      const interactive = rules.flatMap((r) =>
        r.selectors.filter((s) => hasClass(s, cls) && /:(hover|active)/.test(s)),
      )
      expect(interactive.length).toBeGreaterThan(0)
      for (const s of interactive) expect(s, s).toContain(`:not(${ARIA_OFF}`)
    })
  }

  it('an aria-disabled .btn press is cancelled after the .btn presses', () => {
    const press = rules.filter((r) => r.selectors.includes('.btn:not(:disabled):active'))
    const off = rules.filter((r) => r.selectors.some((s) => hasClass(s, '.btn') && s.includes(ARIA_OFF) && s.includes(':active')))
    expect(off.length).toBeGreaterThan(0)
    expect(Math.min(...off.map((r) => r.index))).toBeGreaterThan(Math.max(...press.map((r) => r.index)))
    expect(off.some((r) => /transform:\s*none/.test(r.body) && /filter:\s*none/.test(r.body))).toBe(true)
  })
})
