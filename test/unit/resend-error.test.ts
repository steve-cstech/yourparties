import { describe, it, expect } from 'vitest'
import { resendFailure } from '@/lib/resend-error'

// sendEmail used to log only "Resend responded 422", which hid why mail was refused.
describe('resendFailure', () => {
  it("names Resend's error and its message", () => {
    expect(
      resendFailure(422, { statusCode: 422, name: 'validation_error', message: 'Invalid `to` field.' }),
    ).toBe('Resend responded 422: validation_error: Invalid `to` field.')
  })

  it('never carries an email address', () => {
    const msg = resendFailure(422, {
      name: 'validation_error',
      message: 'Invalid `to` field. a.b+tag@Example.co.uk is not a valid email address.',
    })
    expect(msg).not.toMatch(/@/)
    expect(msg).toContain('[address]')
  })

  it('removes the whole address when its name has an apostrophe', () => {
    for (const address of ["o'brien@example.com", "d'arcy.o'neil@example.co.uk"]) {
      const msg = resendFailure(422, { name: 'validation_error', message: `Invalid \`to\` field. ${address} is not valid.` })
      expect(msg, address).toBe('Resend responded 422: validation_error: Invalid `to` field. [address] is not valid.')
    }
    // A quoted address loses its opening quote with it: too much removed is fine.
    expect(resendFailure(422, { name: 'validation_error', message: "to 'a.b@example.com' refused" })).not.toMatch(/@|a\.b/)
  })

  it('copes with a body that is not Resend JSON', () => {
    expect(resendFailure(502, null)).toBe('Resend responded 502')
    expect(resendFailure(500, 'oops')).toBe('Resend responded 500')
    expect(resendFailure(422, { name: 42 })).toBe('Resend responded 422')
  })

  it('keeps the line short', () => {
    const msg = resendFailure(422, { name: 'validation_error', message: 'x'.repeat(1000) })
    expect(msg.length).toBeLessThanOrEqual(240)
  })
})
