import { describe, it, expect } from 'vitest'
import { formatPence, suggestedPerPersonPence } from '@/lib/money'

describe('formatPence', () => {
  it('drops the decimals for round pounds', () => {
    expect(formatPence(1200)).toBe('£12')
    expect(formatPence(0)).toBe('£0')
    expect(formatPence(10000000)).toBe('£100,000')
  })
  it('shows pence when there are any (including a trailing/leading zero)', () => {
    expect(formatPence(1250)).toBe('£12.50')
    expect(formatPence(1205)).toBe('£12.05')
    expect(formatPence(5)).toBe('£0.05')
  })
  it('groups thousands', () => {
    expect(formatPence(125000)).toBe('£1,250')
  })
})

describe('suggestedPerPersonPence', () => {
  it('splits the total across the guests going', () => {
    expect(suggestedPerPersonPence(4000, 4)).toBe(1000)
    expect(suggestedPerPersonPence(6000, 12)).toBe(500)
  })
  it('rounds UP to the next 10p so the suggestion never undershoots the host', () => {
    expect(suggestedPerPersonPence(1000, 3)).toBe(340) // 333.3p -> 340p
    expect(suggestedPerPersonPence(1001, 2)).toBe(510) // 500.5p -> 510p
  })
  it('returns null when there is nothing honest to suggest', () => {
    expect(suggestedPerPersonPence(null, 4)).toBeNull()
    expect(suggestedPerPersonPence(0, 4)).toBeNull()
    expect(suggestedPerPersonPence(4000, 0)).toBeNull()
  })
})
