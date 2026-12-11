import { describe, expect, it } from 'vitest'
import { COPY_DONE, COPY_FAILED, copyStatusText, shareOutcome } from '@/lib/share-outcome'

describe('shareOutcome', () => {
  it('treats the person closing the share sheet as cancelled (no fallback, no log)', () => {
    expect(shareOutcome(new DOMException('Share canceled', 'AbortError'))).toBe('cancelled')
    expect(shareOutcome({ name: 'AbortError' })).toBe('cancelled')
  })

  it('treats every other rejection as a failure the caller falls back from', () => {
    expect(shareOutcome(new DOMException('No activation', 'NotAllowedError'))).toBe('failed')
    expect(shareOutcome(new DOMException('Bad data', 'DataError'))).toBe('failed')
    expect(shareOutcome(new TypeError('unsupported'))).toBe('failed')
    expect(shareOutcome(new Error('AbortError'))).toBe('failed') // the message isn't the name
    expect(shareOutcome('AbortError')).toBe('failed')
    expect(shareOutcome(null)).toBe('failed')
    expect(shareOutcome(undefined)).toBe('failed')
  })
})

describe('copyStatusText', () => {
  it('is empty while idle, so the live region says nothing', () => {
    expect(copyStatusText({ copied: false, failed: false })).toBe('')
  })

  it('confirms a copy and explains a failure', () => {
    expect(copyStatusText({ copied: true, failed: false })).toBe(COPY_DONE)
    expect(copyStatusText({ copied: false, failed: true })).toBe(COPY_FAILED)
    expect(copyStatusText({ copied: false, failed: true }, 'custom')).toBe('custom')
  })
})
