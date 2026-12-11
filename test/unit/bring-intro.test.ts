import { describe, expect, it } from 'vitest'
import { bringListIntro } from '@/lib/claims-text'
import type { ItemView } from '@/lib/types'

const item = (name: string, remaining: number, claims: { qty: number; mine: boolean }[] = []): ItemView => ({
  id: name,
  name,
  icon: null,
  qty_needed: remaining + claims.reduce((s, c) => s + c.qty, 0),
  remaining,
  claims: claims.map((c, i) => ({ id: `${name}-${i}`, guest_name: 'G', ...c })),
})

const base = { hasName: true, templateKey: 'bbq' as const, hostName: 'Sam' }

describe('bringListIntro', () => {
  it('says the list is empty when it is', () => {
    expect(bringListIntro([], base)).toEqual({ kind: 'empty' })
  })

  it('asks for a name first when the guest has none and claims nothing', () => {
    expect(bringListIntro([item('Burgers', 2)], { ...base, hasName: false })).toEqual({ kind: 'need-name' })
  })

  it('shows one strip before the first claim, with the open count', () => {
    const intro = bringListIntro([item('Burgers', 2), item('Salad', 1)], base)
    expect(intro).toMatchObject({ kind: 'strip', lead: 'Pick something to bring.', open: '2 items still need more' })
  })

  it('keeps the same strip after a claim, only its words change — so the list below never moves', () => {
    const before = bringListIntro([item('Burgers', 1), item('Salad', 1)], base)
    const after = bringListIntro([item('Burgers', 0, [{ qty: 1, mine: true }]), item('Salad', 1)], base)
    expect(before.kind).toBe('strip')
    expect(after).toMatchObject({ kind: 'strip', lead: 'You’re bringing: burgers.', open: '1 item still needs more' })
  })

  it('says a part-claimed item still needs more, and says so when nothing does', () => {
    const part = bringListIntro([item('Drinks', 11, [{ qty: 1, mine: true }])], base)
    expect(part).toMatchObject({ open: '1 item still needs more' })
    const done = bringListIntro([item('Drinks', 0, [{ qty: 12, mine: true }])], base)
    expect(done).toMatchObject({ open: 'All sorted ✓' })
  })

  it('shows the strip to a guest with claims even if their name field is empty', () => {
    const intro = bringListIntro([item('Burgers', 0, [{ qty: 2, mine: true }])], { ...base, hasName: false })
    expect(intro).toMatchObject({ kind: 'strip', lead: 'You’re bringing: 2 burgers.' })
  })

  it('credits the template in a footnote (below the list) only while nothing is claimed', () => {
    expect(bringListIntro([item('Burgers', 2)], base)).toMatchObject({
      footnote: 'Sam started the list from the BBQ template. Nothing’s been claimed yet, so you get first pick.',
    })
    expect(bringListIntro([item('Burgers', 1, [{ qty: 1, mine: false }])], base)).toMatchObject({ footnote: null })
    expect(bringListIntro([item('Burgers', 2)], { ...base, templateKey: 'custom' })).toMatchObject({ footnote: null })
    expect(bringListIntro([item('Burgers', 2)], { ...base, hostName: null })).toMatchObject({
      footnote: 'The list was started from the BBQ template. Nothing’s been claimed yet, so you get first pick.',
    })
  })
})
