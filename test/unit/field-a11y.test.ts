import { describe, expect, it } from 'vitest'
import { describedBy, fieldErrorProps, photoActionLabel } from '@/lib/field-a11y'

describe('describedBy', () => {
  it('joins set ids in order', () => {
    expect(describedBy('a', 'b')).toBe('a b')
  })
  it('skips unset ids', () => {
    expect(describedBy('a', false, null, undefined, '', 'b')).toBe('a b')
  })
  it('is undefined when nothing is set, so the attribute is left off', () => {
    expect(describedBy()).toBeUndefined()
    expect(describedBy(false, null)).toBeUndefined()
  })
})

describe('fieldErrorProps', () => {
  it('marks the field invalid and points at the error while in error', () => {
    expect(fieldErrorProps(true, 'err')).toEqual({ 'aria-invalid': true, 'aria-describedby': 'err' })
  })
  it('claims no error when valid', () => {
    expect(fieldErrorProps(false, 'err')).toEqual({})
  })
  it('keeps hints and puts the error after them', () => {
    expect(fieldErrorProps(true, 'err', 'hint')).toEqual({
      'aria-invalid': true,
      'aria-describedby': 'hint err',
    })
    expect(fieldErrorProps(false, 'err', 'hint', false)).toEqual({ 'aria-describedby': 'hint' })
  })
})

describe('photoActionLabel', () => {
  it('names the uploader', () => {
    expect(photoActionLabel('Remove', 'Sam', 0)).toBe('Remove photo 1 by Sam')
    expect(photoActionLabel('Report', ' Ali ', 3)).toBe('Report photo 4 by Ali')
  })
  it('keeps two photos by the same uploader apart', () => {
    expect(photoActionLabel('Remove', 'Sam', 0)).not.toBe(photoActionLabel('Remove', 'Sam', 1))
  })
  it('falls back to the photo number when nobody is named', () => {
    expect(photoActionLabel('Remove', null, 0)).toBe('Remove photo 1')
    expect(photoActionLabel('Report', '  ', 4)).toBe('Report photo 5')
  })
})
