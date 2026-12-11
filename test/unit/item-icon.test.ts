import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ITEM_ICON_KEYS, guessItemIcon } from '@/lib/item-icons'

// The bring-list icon guess is a regex walk where the first match wins, so these
// cases double as the ordering contract (Ice before drinks, Prosecco before the
// generic drink rule, Veggie sausages before veg, Buns → bread).
describe('guessItemIcon', () => {
  it.each([
    ['Ice', 'ice'],
    ['Bag of ice', 'ice'],
    ['Prosecco', 'glass'],
    ['Beer', 'bottle'],
    ['Veggie sausages', 'sausage'],
    ['Burgers', 'burger'],
    ['Buns', 'bread'],
    ["Steph's famous slaw", 'leaf'],
    ['Charcoal', 'flame'],
    ['Mulled wine', 'glass'],
    ['Something to drink', 'bottle'],
    ['Paper plates', 'plate'],
    // A wrapped gift must stay on the gift icon, while the documented
    // "gift wrap" → bread trade-off holds.
    ['Wrapped gift (£10 limit)', 'gift'],
    ['Gift wrap', 'bread'],
    // Ice cream is a dessert, not a bag of ice; cheesecake isn't a cheese board.
    ['Ice cream', 'cake'],
    ['Ice lollies', 'cake'],
    ['Ice-cream', 'cake'],
    ['Ice-lollies', 'cake'],
    ['Cheesecake', 'cake'],
    ['Cheese board', 'leaf'],
  ])('%s → %s', (name, expected) => {
    expect(guessItemIcon(name)).toBe(expected)
  })

  it('falls back to the plate for anything unrecognised', () => {
    expect(guessItemIcon('Extra chairs')).toBe('plate')
    expect(guessItemIcon('')).toBe('plate')
  })
})

// The key list lives in two places — this module and the items.icon CHECK in
// 0019_item_icon.sql — and a key present in one but not the other is a silent
// write failure when a host picks it (zod says yes, Postgres says no). So read the
// migration back and compare.
describe('items.icon CHECK sync (0019_item_icon.sql)', () => {
  const sql = readFileSync(
    fileURLToPath(new URL('../../supabase/migrations/0019_item_icon.sql', import.meta.url)),
    'utf8',
  )

  it('allows exactly ITEM_ICON_KEYS', () => {
    const m = sql.match(/icon in \(([^)]*)\)/)
    expect(m, 'could not find the items.icon CHECK in 0019_item_icon.sql').toBeTruthy()
    const keys = (m?.[1].match(/'[a-z_]+'/g) ?? []).map((s) => s.replace(/'/g, ''))
    expect(keys).toHaveLength(ITEM_ICON_KEYS.length)
    expect(keys.sort()).toEqual([...ITEM_ICON_KEYS].sort())
  })
})
