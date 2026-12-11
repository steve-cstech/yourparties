import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DIETARY_KEYS, SENSITIVE_NEEDS, foodItemQty } from '@/lib/dietary'
import { foodNeedsView } from '@/lib/food-needs'

// Food needs include special-category data (UK GDPR Article 9: a nut allergy is
// health, halal and kosher religious belief). The guest's tick is their explicit
// consent, and the privacy page, /trust and the store answers must all say so.
const read = (file: string) =>
  readFileSync(fileURLToPath(new URL(`../../${file}`, import.meta.url)), 'utf8')
    // Comments don't reach the reader: only the visible words count.
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    // JSX and Markdown wrap lines; compare the words.
    .replace(/&rsquo;/g, '’')
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/\{' '\}/g, ' ')
    .replace(/\s+/g, ' ')

describe('food needs: explicit consent', () => {
  it('the privacy page explains the special-category data and the consent, in its own section', () => {
    const page = read('src/app/privacy/page.tsx')
    const start = page.indexOf('<h2 id="food-needs">Food needs</h2>')
    expect(start).toBeGreaterThan(-1)
    const section = page.slice(start, page.indexOf('<h2', start + 1))
    expect(section).toMatch(/something about your health \(an allergy\) or your religious belief/)
    expect(section).toMatch(/explicit consent to share it with that party’s host/)
    expect(section).toMatch(/Nothing is ticked for you\./)
    expect(section).toMatch(/untick them at any time and save, which removes them/)
    expect(section).toMatch(/can’t go" clears them/)
    expect(section).toMatch(/never use them for anything else/)
    // The host's one-tap item is on the shared list; the page says so, and that
    // the sensitive ones never carry a count.
    expect(section).toMatch(/the host can add a matching item to the bring list every guest sees/i)
    expect(section).toMatch(/never shows how many of you ticked it/)
  })

  it('the trust page promise matches: the tick is the guest agreeing to share', () => {
    const page = read('src/app/trust/page.tsx')
    expect(page).toMatch(/Food needs are for you only\./)
    expect(page).toMatch(/a tick is them agreeing to share it with you/)
    expect(page).toMatch(/Nothing is ticked for them/)
    expect(page).toMatch(/untick it any time/)
    expect(page).toMatch(/never shows how many ticked it/)
  })

  it('the store answers record the decision, not an open question', () => {
    const doc = read('docs/store/privacy-answers.md')
    expect(doc).not.toMatch(/To decide \(Steve\)[^.]*food needs/i)
    expect(doc).toMatch(/Health & Fitness → Health/)
    expect(doc).toMatch(/Sensitive Info/)
    expect(doc).toMatch(/Health info/)
    expect(doc).toMatch(/Religious or other beliefs/)
  })
})

// "Add to list" puts an item on the bring list every guest sees. Sized to the count
// of ticks, "Kosher option ×1" at a small party all but names the guest, which the
// tick never agreed to; so the health and belief needs are added as one, whatever
// the count, and the host's card says the item is public.
describe('food needs: the one-tap item never discloses a sensitive count', () => {
  it('the sensitive needs are the allergy and the religious ones', () => {
    expect([...SENSITIVE_NEEDS].sort()).toEqual(['halal', 'kosher', 'nut_allergy'])
  })

  it('sizes ordinary needs to the count, sensitive ones to one', () => {
    for (const k of DIETARY_KEYS) {
      expect(foodItemQty(k, 3)).toBe(SENSITIVE_NEEDS.has(k) ? 1 : 3)
    }
  })

  it('the summary offers the same amount the server adds', () => {
    const view = foodNeedsView(
      [
        { guest_name: 'Sam', status: 'yes', dietary: ['kosher', 'vegan'] },
        { guest_name: 'Jo', status: 'yes', dietary: ['kosher', 'vegan'] },
      ],
      [],
    )
    const byKey = Object.fromEntries(view!.needs.map((n) => [n.key, n]))
    expect(byKey.kosher.itemQty).toBe(1)
    expect(byKey.vegan.itemQty).toBe(2)
  })

  it('the host card warns that an added item, and its amount, are public', () => {
    const code = read('src/components/HostAdmin.tsx')
    const card = code.slice(code.indexOf('className="card foodneeds"'), code.indexOf('</section>', code.indexOf('className="card foodneeds"')))
    expect(card).toMatch(/Only you see these\./)
    expect(card).toMatch(/An item you add goes on the bring list every guest sees/)
    expect(card).toContain("×${n.itemQty} to the bring-list")
  })
})
