import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { hasClass, parseRules, readGlobalsCss } from '../css-rules'

const css = readGlobalsCss()
const rules = parseRules(css)

// Rules for `cls` nested in an at-rule whose prelude matches `media`.
function under(media: RegExp, cls: string) {
  return rules.filter((r) => r.ancestors.some((a) => media.test(a)) && r.selectors.some((s) => hasClass(s, cls)))
}

describe('translucent chrome has solid fallbacks', () => {
  const CONTRAST = /prefers-contrast:\s*more/
  const TRANSPARENCY = /prefers-reduced-transparency:\s*reduce/

  for (const cls of ['.host-tabbar', '.sticky-cta']) {
    it(`${cls} turns solid under Increase Contrast`, () => {
      const r = under(CONTRAST, cls)
      expect(r.some((x) => /backdrop-filter:\s*none/.test(x.body)), cls).toBe(true)
      expect(r.some((x) => /border-top:[^;]*var\(--ink\)/.test(x.body)), `${cls} needs a defined top edge`).toBe(true)
    })
  }

  for (const cls of ['.host-tabbar', '.sticky-cta', '.cover__pill', '.cover__avatar']) {
    it(`${cls} drops its blur under Reduce Transparency`, () => {
      expect(under(TRANSPARENCY, cls).some((x) => /backdrop-filter:\s*none/.test(x.body)), cls).toBe(true)
    })
  }

  it('Increase Contrast darkens the hairlines and the faintest text', () => {
    const root = rules.filter((r) => r.selectors.includes(':root') && r.ancestors.some((a) => CONTRAST.test(a)))
    const body = root.map((r) => r.body).join(';')
    for (const token of ['--line', '--line-soft', '--line-ui', '--muted-2']) {
      expect(body, token).toMatch(new RegExp(`${token}:`))
    }
  })
})

describe('fixed bottom bars', () => {
  it('reserve their clearance in rem, so it grows with the reader’s text size', () => {
    const defs = [...css.matchAll(/--fixed-bar-clear:\s*([^;]+);/g)].map((m) => m[1])
    expect(defs.length).toBeGreaterThan(0)
    for (const d of defs) expect(d, d).toMatch(/^calc\(\d+(\.\d+)?rem \+ env\(safe-area-inset-bottom\)\)$/)
  })
})

describe('safe areas (viewport-fit=cover)', () => {
  // Landscape iPhones draw under the notch once the viewport is `cover`: each
  // page shell and fixed bar pads both sides by at least the safe-area inset.
  // The landing page has no .shell: its full-width blocks and the site footer
  // (on every page) carry their own gutters, so they are on the list too.
  // Only rules naming the class are checked; a rule reaching the same element
  // by another selector is not.
  const SIDES = /padding-inline:[^;]*env\(safe-area-inset-left\)[^;]*env\(safe-area-inset-right\)/

  const PADDED = [
    '.shell', '.shell--wide', '.host-tabbar', '.sticky-cta', '.icon-pick__pop--sheet', '.toast-stack',
    '.nav', '.hero__inner', '.how', '.facts', '.cta-band', '.apps', '.site-footer',
  ]
  for (const cls of PADDED) {
    it(`${cls} pads its sides by the safe area`, () => {
      const own = rules.filter((r) => r.selectors.some((s) => hasClass(s, cls)))
      expect(own.some((r) => SIDES.test(r.body)), cls).toBe(true)
      // A later shorthand `padding:` with no padding-inline after it would undo it.
      for (const r of own) {
        const lastShorthand = r.body.lastIndexOf('padding:')
        if (lastShorthand < 0) continue
        expect(r.body.slice(lastShorthand), `${cls}: ${r.selectors.join(', ')}`).toMatch(SIDES)
      }
    })
  }
})

describe('fixed bottom bars keep focused controls clear', () => {
  const MOBILE = /max-width:\s*899px/

  for (const bar of ['.host-tabbar', '.sticky-cta--mobile']) {
    it(`html:has(${bar}) scroll-pads by the bar's clearance`, () => {
      const clear = rules.find(
        (r) => r.ancestors.some((a) => MOBILE.test(a)) && r.selectors.includes(`body:has(${bar})`),
      )
      const value = clear?.body.match(/--fixed-bar-clear:\s*([^;]+);/)?.[1].trim()
      expect(value, `body:has(${bar}) sets --fixed-bar-clear`).toBeTruthy()
      const pad = rules.find(
        (r) => r.ancestors.some((a) => MOBILE.test(a)) && r.selectors.includes(`html:has(${bar})`),
      )
      expect(pad?.body.match(/scroll-padding-bottom:\s*([^;]+);/)?.[1].trim(), bar).toBe(value)
    })
  }
})

describe('the page bottom clears the fixed bar', () => {
  // Scrolled to the very end, the last content (the guest page's "Report this
  // party", the footer's links) must sit above the sticky "make yours" bar or
  // the host tab bar: the footer, last on every page, pads by the clearance.
  it('.site-footer pads its bottom by --fixed-bar-clear', () => {
    const own = rules.filter((r) => r.ancestors.length === 0 && r.selectors.includes('.site-footer'))
    expect(own.some((r) => /padding:[^;]*var\(--fixed-bar-clear/.test(r.body))).toBe(true)
  })
})

// A message that appears under the control that caused it (a refused RSVP, a
// form error, the "bringing anyone?" reveal) may land behind a fixed bottom bar.
// It scrolls itself into view (block: 'nearest', which honours the html
// scroll-padding pinned above) through useRevealOnShow.
describe('appearing messages scroll clear of the fixed bars', () => {
  const src = (f: string) => readFileSync(fileURLToPath(new URL(`../../src/components/${f}`, import.meta.url)), 'utf8')

  it('useRevealOnShow scrolls by the nearest edge', () => {
    expect(src('use-reveal.ts')).toMatch(/scrollIntoView\(\{\s*block:\s*'nearest'/)
  })
  it('LiveError reveals its message', () => {
    expect(src('LiveError.tsx')).toMatch(/useRevealOnShow(<\w+>)?\(/)
  })
  it('the RSVP result line and the "bringing anyone?" reveal scroll into view', () => {
    const rsvp = src('RsvpWidget.tsx')
    expect(rsvp.match(/useRevealOnShow(<\w+>)?\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
  })
})

describe('container-query overrides', () => {
  // A rule inside @container only wins over a same-selector base rule that
  // comes BEFORE it (equal specificity, so source order decides).
  it('come after the base rules they override', () => {
    const inContainer = rules.filter((r) => r.ancestors.some((a) => a.startsWith('@container')))
    expect(inContainer.length).toBeGreaterThan(0)
    for (const r of inContainer) {
      for (const sel of r.selectors) {
        const laterBase = rules.find(
          (b) => b.ancestors.length === 0 && b.index > r.index && b.selectors.includes(sel),
        )
        expect(laterBase, `${sel} in @container is overridden by a later base rule`).toBeUndefined()
      }
    }
  })
})

describe('keyboard focus in forced colors (Windows High Contrast)', () => {
  const FORCED = /forced-colors:\s*active/

  it('the global :focus-visible ring keeps a (transparent) outline instead of removing it', () => {
    const global = rules.filter((r) => r.ancestors.length === 0 && r.selectors.includes(':focus-visible'))
    expect(global.length).toBeGreaterThan(0)
    for (const r of global) {
      expect(r.body).not.toMatch(/outline:\s*(none|0)\b/)
      expect(r.body).toMatch(/outline:\s*2px solid transparent/)
    }
  })

  it('no focus rule removes the outline', () => {
    for (const r of rules.filter((x) => x.selectors.some((s) => s.includes(':focus')))) {
      expect(r.body, r.selectors.join(', ')).not.toMatch(/outline:\s*(none|0)\b/)
    }
  })

  it('a forced-colors block paints the switch, selected states and shadow-only focus rings', () => {
    for (const cls of ['.switch', '.switch__knob', '.seg__opt--on', '.icon-pick__cell', '.chip', '.tile__face', '.icon-pick__trigger', '.cover-edit__pill']) {
      expect(under(FORCED, cls).length, cls).toBeGreaterThan(0)
    }
  })

  it('forced colors shows selection with a border, never the outline that focus uses', () => {
    // The parser blanks string contents, so the icon cell is matched by its attribute prefix.
    for (const sel of ['.seg__opt--on', '.icon-pick__cell[aria-selected=', '.chip input:checked + span', '.tile input:checked + .tile__face']) {
      const r = rules.filter((x) => x.ancestors.some((a) => FORCED.test(a)) && x.selectors.some((s) => s === sel || (sel.endsWith('=') && s.startsWith(sel))))
      expect(r.length, sel).toBeGreaterThan(0)
      for (const x of r) {
        expect(x.body, sel).toMatch(/border:\s*3px solid Highlight/)
        expect(x.body, sel).not.toMatch(/outline/)
      }
    }
  })
})

// The mobile icon sheet is a modal <dialog> (IconPicker.tsx). The UA hides a
// dialog without [open]; ours stays painted after close() while the spring
// carries it away, keyed on its data-state. A bare `display` on the dialog would
// paint it whenever it's in the DOM regardless of state, so every rule that
// sets display must be qualified by [data-state or [open.
describe('the icon sheet dialog', () => {
  const dialogRules = rules.filter((r) => r.selectors.some((s) => hasClass(s, '.icon-pick__dialog')))

  it('sets display only under [data-state or [open', () => {
    const displaying = dialogRules.filter((r) => /(^|[;\s])display:/.test(r.body))
    expect(displaying.length).toBeGreaterThan(0)
    for (const r of displaying) {
      for (const s of r.selectors.filter((x) => hasClass(x, '.icon-pick__dialog'))) {
        expect(s, s).toMatch(/\[(data-state|open)/)
      }
    }
  })

  it('stays painted, but lets taps through, while closing', () => {
    const closing = dialogRules.filter((r) => r.selectors.some((s) => s.includes('[data-state=')))
    expect(closing.some((r) => /pointer-events:\s*none/.test(r.body))).toBe(true)
  })

  it('contains overscroll instead of locking the body, and the sheet scrolls at large text', () => {
    expect(dialogRules.some((r) => r.selectors.some((s) => s.includes(':modal')) && /overscroll-behavior:\s*contain/.test(r.body))).toBe(true)
    const sheet = rules.filter((r) => r.selectors.includes('.icon-pick__pop--sheet'))
    const body = sheet.map((r) => r.body).join(';')
    expect(body).toMatch(/max-height:\s*100dvh/)
    expect(body).toMatch(/overflow-y:\s*auto/)
    expect(body).toMatch(/overscroll-behavior:\s*contain/)
    expect(rules.some((r) => r.selectors.includes('.icon-pick__pop--sheet .icon-pick__grid') && /touch-action:\s*pan-y/.test(r.body))).toBe(true)
  })

  it('holds the page still only while the sheet is modal (CSS, not a JS lock)', () => {
    const lock = rules.filter((r) => r.selectors.includes('html:has(.icon-pick__dialog:modal)'))
    expect(lock.some((r) => /overflow:\s*hidden/.test(r.body))).toBe(true)
  })

  it('keeps the grabber and Done in view when the sheet scrolls', () => {
    const drag = rules.filter((r) => r.selectors.includes('.icon-pick__pop--sheet .icon-pick__drag'))
    expect(drag.some((r) => /position:\s*sticky/.test(r.body) && /top:\s*0/.test(r.body))).toBe(true)
  })

  it('keeps ::backdrop clear (the scrim is a child the spring fades)', () => {
    const backdrop = dialogRules.filter((r) => r.selectors.some((s) => s.includes('::backdrop')))
    expect(backdrop.some((r) => /background:\s*transparent/.test(r.body))).toBe(true)
  })
})

describe('the sticky "make yours" button', () => {
  it('is a block-level flex box, so margin: auto centres it on a wide (sideways) phone', () => {
    // .btn is inline-flex, and margin: auto does nothing to an inline box: the
    // button sat at the left edge in landscape.
    const btn = rules.filter((r) => r.selectors.includes('.sticky-cta .btn') && r.ancestors.length === 0)
    expect(btn).toHaveLength(1)
    expect(btn[0].body).toMatch(/display\s*:\s*flex\b/)
    expect(btn[0].body).toMatch(/margin\s*:\s*0 auto/)
  })
})

describe('keyboard focus on the white button (closing band)', () => {
  // On the dark band the focus ring is white. Drawn straight against the white
  // button it only makes the button look bigger, so this ring starts with a dark
  // gap and the white ring sits outside it. (The hero is paper since 2026-11-23:
  // its button is the dark .btn-primary with the ordinary focus ring.)
  const ring = rules.filter((r) => r.selectors.some((s) => /\.btn-light:focus-visible$/.test(s)))

  it('covers the closing band, where the button appears on a dark ground', () => {
    const selectors = ring.flatMap((r) => r.selectors)
    expect(selectors).toContain('.cta-band .btn-light:focus-visible')
  })

  it('puts a dark gap between the button and the white ring', () => {
    expect(ring.length).toBeGreaterThan(0)
    for (const r of ring) {
      const shadows = /box-shadow:\s*([^;]+)/.exec(r.body)?.[1].split(/,(?![^(]*\))/).map((s) => s.trim()) ?? []
      expect(shadows.length).toBe(2)
      expect(shadows[0]).toMatch(/^0 0 0 3px #171311$/)
      expect(shadows[1]).toMatch(/^0 0 0 6px #fff$/)
    }
  })
})
