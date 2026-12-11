import { describe, it, expect } from 'vitest'
import { errorMessageFor } from '@/app/account/delete/errors'

describe('errorMessageFor (/account/delete?error=)', () => {
  it('maps each error deleteMyAccount redirects with', () => {
    for (const key of ['confirm', 'reauth', 'failed']) expect(errorMessageFor(key)).toEqual(expect.any(String))
  })

  it('ignores anything else, inherited Object keys included', () => {
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'nope', '']) {
      expect(errorMessageFor(key)).toBeUndefined()
    }
    expect(errorMessageFor(undefined)).toBeUndefined()
    expect(errorMessageFor(['confirm'])).toBeUndefined()
  })
})
