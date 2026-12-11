import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The runner has no DOM, so the food-needs client rules are pinned on the source
// (like icon-picker-dialog.test.ts); their behaviour is checked in a browser.
const read = (file: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/components/${file}`, import.meta.url)), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')

describe('HostAdmin food-needs "Add to list"', () => {
  const code = read('HostAdmin.tsx')
  const body = code.slice(code.indexOf('const addFoodItem'), code.indexOf('const focusLater'))

  it('sends pending Undo removals before asking the server, as the card already hides them', () => {
    expect(body).toContain('hostAddFoodItem(')
    expect(body).toMatch(/await removals\.flush\(\)[\s\S]*?hostAddFoodItem\(/)
  })
})

describe('RsvpWidget food ticks', () => {
  const code = read('RsvpWidget.tsx')

  it("re-seeds the ticks when the stored needs change (a can't go clears them on the server)", () => {
    expect(code).toMatch(/if \(foodFrom !== storedFood\)[\s\S]*?setFood\(new Set\(myDietary\)\)/)
  })

  it("drops the ticks once a can't go reply is saved, so the next yes doesn't resend them", () => {
    expect(code).toMatch(/if \(s === 'no'\) setFood\(new Set\(\)\)/)
  })
})

// Some food needs are special-category data (a nut allergy is health, halal and
// kosher religious belief), so a tick must be the guest's explicit agreement to
// share it with the host, and taking it back must be as easy as giving it.
describe('RsvpWidget food ticks are explicit agreement', () => {
  const code = read('RsvpWidget.tsx')
  const panel = code.slice(code.indexOf('const foodRow'), code.indexOf('let detail'))

  it('says a tick shares it with the host only, and that it can be unticked', () => {
    expect(panel).toContain('Only the host sees this. Ticking one agrees to share it with the host.')
    expect(panel).toMatch(/Untick to take it back any time\./)
  })

  it('never pre-ticks: the boxes start from the guest\'s own stored ticks only', () => {
    expect(code).toMatch(/useState<ReadonlySet<DietaryKey>>\(\(\) => new Set\(myDietary\)\)/)
    expect(code).toMatch(/myDietary = NO_DIETARY/)
    expect(code).toMatch(/const NO_DIETARY: DietaryKey\[\] = \[\]/)
    expect(panel).not.toMatch(/defaultChecked/)
    expect(panel).toMatch(/checked=\{food\.has\(k\)\}/)
  })

  it("unticking everything that was stored sends 'none', which clears it", () => {
    expect(code).toMatch(/food\.size > 0[\s\S]*?: myDietary\.length > 0\s*\?\s*DIETARY_NONE/)
  })
})
