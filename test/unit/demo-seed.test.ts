import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  DEMO_RSVPS,
  DEMO_SETS,
  demoBringList,
  demoPictureRows,
  demoOccasion,
  demoSetFor,
  demoSetInSeason,
  nextDemoStart,
} from '@/lib/demo-seed'
import { isGuestToken } from '@/lib/tokens'

const DAY = 24 * 60 * 60 * 1000

describe('nextDemoStart', () => {
  it('is the first Saturday at least ten days out, at 18:00 UTC', () => {
    // Sun 22 Nov 2026 → +10 days is Wed 2 Dec → Sat 5 Dec.
    expect(nextDemoStart(new Date('2026-11-22T09:30:00Z')).toISOString()).toBe('2026-12-05T18:00:00.000Z')
    // Wed 25 Nov → +10 is Sat 5 Dec itself.
    expect(nextDemoStart(new Date('2026-11-25T23:59:00Z')).toISOString()).toBe('2026-12-05T18:00:00.000Z')
    // Thu 26 Nov → +10 is Sun 6 Dec → the next Saturday, 12 Dec.
    expect(nextDemoStart(new Date('2026-11-26T00:00:00Z')).toISOString()).toBe('2026-12-12T18:00:00.000Z')
  })

  it('is always a Saturday evening between about 9 and 17 days ahead, for every day of the week', () => {
    const start = Date.UTC(2026, 0, 1)
    for (let h = 0; h < 14 * 24; h += 5) {
      const now = new Date(start + h * 3600e3)
      const at = nextDemoStart(now)
      expect(at.getUTCDay()).toBe(6)
      expect(at.getUTCHours()).toBe(18)
      const ahead = (at.getTime() - now.getTime()) / DAY
      expect(ahead).toBeGreaterThan(9)
      expect(ahead).toBeLessThan(17)
    }
  })

  it('holds the same date for a week, so a returning visitor sees the same party', () => {
    const dates = new Set<string>()
    // Thu 26 Nov to Wed 2 Dec: one week, one date.
    for (let d = 0; d < 7; d++) dates.add(nextDemoStart(new Date(Date.UTC(2026, 10, 26 + d, 12))).toISOString())
    expect([...dates]).toEqual(['2026-12-12T18:00:00.000Z'])
  })
})

describe('the demo seed', () => {
  const sets = Object.entries(DEMO_SETS)

  it('claims only items it lists, and never more than an item needs', () => {
    for (const [key, set] of sets) {
      const need = Object.fromEntries(set.items.map((i) => [i.name, i.qty_needed]))
      for (const c of set.claims) {
        expect(need[c.item], `${key}: ${c.item}`).toBeDefined()
        expect(c.qty, `${key}: ${c.item}`).toBeLessThanOrEqual(need[c.item])
      }
    }
  })

  it("uses guest tokens no visitor's cookie can ever hold", () => {
    // A real guest cookie must be 32 hex (isGuestToken), so nobody can claim to be a
    // seeded guest and edit their rows.
    const claims = sets.flatMap(([, set]) => set.claims)
    for (const t of [...claims, ...DEMO_RSVPS].map((r) => r.guest_token)) expect(isGuestToken(t)).toBe(false)
  })

  it("draws the Christmas card's items with the right pictures", () => {
    // The hero card shows the first part-claimed and the first covered item: mulled
    // wine (a glass, from its name) and the cheese board (a plate, set by hand; the
    // name alone guesses a leaf).
    const list = demoBringList(DEMO_SETS.christmas_do)
    expect(list.find((i) => i.by && i.left > 0)?.name).toBe('Mulled wine')
    expect(list.find((i) => i.by && i.left === 0)).toMatchObject({ name: 'Cheese board', icon: 'plate' })
  })

  it('every set is filed under its own template, and shows a part-claimed and a covered item', () => {
    // The landing's hero card shows one of each: "4 still needed" and "All sorted".
    for (const [key, set] of sets) {
      expect(set.party.template_key).toBe(key)
      expect(demoSetFor(key)).toBe(set)
      const list = demoBringList(set)
      expect(list.some((i) => i.by && i.left > 0), key).toBe(true)
      expect(list.some((i) => i.by && i.left === 0), key).toBe(true)
    }
    expect(demoSetFor(null)).toBe(DEMO_SETS.bbq)
    expect(demoSetFor('games_night')).toBe(DEMO_SETS.bbq)
  })

  it('says who is bringing what, and how much is still needed', () => {
    expect(demoBringList(DEMO_SETS.bbq).slice(0, 3)).toEqual([
      { name: 'Burgers', icon: null, by: 'Sam is bringing 6', left: 4, claims: [{ name: 'Sam', qty: 6 }] },
      { name: 'Buns', icon: null, by: '', left: 10, claims: [] },
      { name: 'Charcoal', icon: null, by: 'Alex', left: 0, claims: [{ name: 'Alex', qty: 1 }] },
    ])
  })

  it('gives Priya a claim in every set, within the rows the walkthrough shows', () => {
    // The landing's step-3 picture draws the replying guest's own row ("Priya · 2,
    // you"); it shows four rows, hers among them.
    for (const [key, set] of Object.entries(DEMO_SETS)) {
      const shown = demoPictureRows(set, 'Priya')
      expect(shown).toHaveLength(4)
      expect(shown.some((i) => i.claims.some((c) => c.name === 'Priya')), key).toBe(true)
      // One covered row too, and in the live page's order: what's still needed first.
      expect(shown.some((i) => i.left === 0), key).toBe(true)
      const firstCovered = shown.findIndex((i) => i.left === 0)
      expect(shown.slice(firstCovered).every((i) => i.left === 0), key).toBe(true)
    }
  })

  it('follows the calendar: a barbecue in summer, a Christmas do before Christmas, a housewarming otherwise', () => {
    const on = (iso: string) => demoOccasion(new Date(iso))
    expect(on('2026-05-02T18:00:00Z')).toBe('bbq')
    expect(on('2026-09-26T18:00:00Z')).toBe('bbq')
    expect(on('2026-10-03T18:00:00Z')).toBe('house_party')
    expect(on('2026-11-14T18:00:00Z')).toBe('house_party')
    expect(on('2026-11-21T18:00:00Z')).toBe('christmas_do')
    expect(on('2026-12-05T18:00:00Z')).toBe('christmas_do')
    expect(on('2026-12-26T18:00:00Z')).toBe('house_party')
    expect(on('2027-02-06T18:00:00Z')).toBe('house_party')
  })

  it('swaps a stored example that is out of season, until the daily reset catches up', () => {
    const december = new Date('2026-12-05T18:00:00Z')
    // The barbecue the reset left before the season turned, with either apostrophe.
    expect(demoSetInSeason({ templateKey: 'bbq', title: "Maya's Rooftop BBQ" }, december)).toBe(DEMO_SETS.christmas_do)
    expect(demoSetInSeason({ templateKey: 'bbq', title: DEMO_SETS.bbq.party.title }, december)).toBe(DEMO_SETS.christmas_do)
    // Already in season: show the stored party as it is.
    expect(demoSetInSeason({ templateKey: 'christmas_do', title: DEMO_SETS.christmas_do.party.title }, december)).toBeNull()
    expect(demoSetInSeason({ templateKey: 'bbq', title: DEMO_SETS.bbq.party.title }, new Date('2026-07-04T18:00:00Z'))).toBeNull()
    // Not one of ours any more (renamed, or another template): never swapped.
    expect(demoSetInSeason({ templateKey: 'bbq', title: 'Our street party' }, december)).toBeNull()
    expect(demoSetInSeason({ templateKey: 'games_night', title: DEMO_SETS.bbq.party.title }, december)).toBeNull()
    expect(demoSetInSeason({ templateKey: null, title: DEMO_SETS.bbq.party.title }, december)).toBeNull()
  })

  it('has no runtime imports, so scripts/seed-demo.mjs can load it with plain node', () => {
    const src = readFileSync(new URL('../../src/lib/demo-seed.ts', import.meta.url), 'utf8')
    const imports = src.split('\n').filter((l) => /^\s*import\s/.test(l))
    for (const line of imports) expect(line).toMatch(/^\s*import\s+type\s/)
  })
})
