import { describe, expect, it } from 'vitest'
import { orderItems, rankOf } from '@/lib/bring-order'

const item = (id: string, remaining: number) => ({ id, remaining })
const ids = (xs: { id: string }[]) => xs.map((x) => x.id)

describe('rankOf', () => {
  it('puts open items first, then full ones, each in source order', () => {
    const rank = rankOf([item('a', 0), item('b', 2), item('c', 0), item('d', 1)])
    expect(ids(orderItems([item('a', 0), item('b', 2), item('c', 0), item('d', 1)], rank))).toEqual(['b', 'd', 'a', 'c'])
  })
})

describe('orderItems with a frozen rank', () => {
  const first = [item('drinks', 2), item('burgers', 1), item('salad', 1), item('charcoal', 0)]
  const rank = rankOf(first)

  it('keeps a row in place when a claim fills it, so the next row never slides under the finger', () => {
    const afterClaim = [item('drinks', 2), item('burgers', 0), item('salad', 1), item('charcoal', 0)]
    expect(ids(orderItems(afterClaim, rank))).toEqual(['drinks', 'burgers', 'salad', 'charcoal'])
  })

  it('keeps a full row in place when it reopens', () => {
    const reopened = [item('drinks', 2), item('burgers', 1), item('salad', 1), item('charcoal', 1)]
    expect(ids(orderItems(reopened, rank))).toEqual(['drinks', 'burgers', 'salad', 'charcoal'])
  })

  it('appends items the host added since, at the very end in source order', () => {
    const added = [item('ice', 0), ...first, item('cups', 3)]
    expect(ids(orderItems(added, rank))).toEqual(['drinks', 'burgers', 'salad', 'charcoal', 'ice', 'cups'])
  })

  it('drops items the host removed', () => {
    const removed = first.filter((it) => it.id !== 'salad')
    expect(ids(orderItems(removed, rank))).toEqual(['drinks', 'burgers', 'charcoal'])
  })

  it('returns the items themselves, with their live values', () => {
    const live = [item('drinks', 0), item('burgers', 1), item('salad', 1), item('charcoal', 0)]
    expect(orderItems(live, rank)[0]).toBe(live[0])
  })
})
