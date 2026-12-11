import { describe, it, expect } from 'vitest'
import { constantTimeEqual } from '@/lib/parties'

// Used to verify host_token. Must compare by value without leaking length and
// without throwing on length mismatch.
describe('constantTimeEqual', () => {
  it('is true for identical strings', () => {
    expect(constantTimeEqual('s2G6z1ksNsbD', 's2G6z1ksNsbD')).toBe(true)
  })
  it('is false for different strings of equal length', () => {
    expect(constantTimeEqual('aaaaaaaa', 'aaaaaaab')).toBe(false)
  })
  it('is false (not throwing) for different lengths', () => {
    expect(constantTimeEqual('short', 'a-much-longer-token')).toBe(false)
  })
  it('handles empty input safely', () => {
    expect(constantTimeEqual('', 'x')).toBe(false)
    expect(constantTimeEqual('', '')).toBe(true)
  })
})
