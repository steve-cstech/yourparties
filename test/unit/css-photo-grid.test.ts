import { describe, it, expect } from 'vitest'
import { parseRules, readGlobalsCss, hasClass } from '../css-rules'

// SIZES.photo.wall / wallFirst (image-variants.ts) are worked out from the columns
// the recap wall really draws: .photo-grid.photo-grid--recap, four columns with an
// 8px gap from 900px (the first tile two by two) and two columns below. The doubled
// class is what lets them beat .photo-grid's auto-fill columns, which come later in
// globals.css. If any of this changes, the tile widths change and the sizes must be
// re-checked — this test fails first.

const rules = parseRules(readGlobalsCss())
const setsColumns = (body: string) => /grid-template-columns\s*:/.test(body)
const RECAP = '.photo-grid.photo-grid--recap'
const PHONE = /max-width:\s*899px/

describe('recap photo wall columns (pinned for SIZES.photo)', () => {
  it('.photo-grid (the other walls) draws auto-fill columns of at least 96px', () => {
    const base = rules.filter((r) => r.selectors.includes('.photo-grid') && r.ancestors.length === 0)
    expect(base).toHaveLength(1)
    expect(base[0].body).toMatch(/grid-template-columns\s*:\s*repeat\(auto-fill,\s*minmax\(96px,\s*1fr\)\)/)
  })

  it('the recap wall is four columns with an 8px gap, the first tile two by two', () => {
    const wide = rules.filter((r) => r.selectors.includes(RECAP) && r.ancestors.length === 0)
    expect(wide).toHaveLength(1)
    expect(wide[0].body).toMatch(/grid-template-columns\s*:\s*repeat\(4,\s*1fr\)/)
    expect(wide[0].body).toMatch(/gap\s*:\s*8px/)
    const first = rules.find((r) => r.selectors.includes(`${RECAP} .photo-grid__item:first-child`) && r.ancestors.length === 0)
    expect(first?.body).toMatch(/grid-column\s*:\s*span 2/)
    expect(first?.body).toMatch(/grid-row\s*:\s*span 2/)
  })

  it('below 900px the recap wall is two columns and the first tile is ordinary', () => {
    const narrow = rules.filter((r) => r.selectors.includes(RECAP) && r.ancestors.some((a) => PHONE.test(a)))
    expect(narrow).toHaveLength(1)
    expect(narrow[0].body).toMatch(/grid-template-columns\s*:\s*repeat\(2,\s*1fr\)/)
    const first = rules.find(
      (r) => r.selectors.includes(`${RECAP} .photo-grid__item:first-child`) && r.ancestors.some((a) => PHONE.test(a)),
    )
    expect(first?.body).toMatch(/grid-column\s*:\s*auto/)
  })

  it('every rule that sets the recap wall columns uses the doubled class (a single class would lose)', () => {
    const recap = rules.filter(
      (r) => setsColumns(r.body) && r.selectors.some((s) => hasClass(s, 'photo-grid--recap')),
    )
    expect(recap.length).toBeGreaterThan(0)
    for (const r of recap) for (const s of r.selectors) expect(s).toBe(RECAP)
  })
})
