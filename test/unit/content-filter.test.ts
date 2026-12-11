import { describe, expect, it } from 'vitest'
import { BLOCKED_TERMS, FRIENDLY_MESSAGE, isFriendly } from '@/lib/content-filter'

describe('isFriendly', () => {
  it('refuses every listed term, whole-word, in any case or accent', () => {
    for (const w of BLOCKED_TERMS) {
      expect(isFriendly(w), w).toBe(false)
      expect(isFriendly(w.toUpperCase()), w).toBe(false)
      expect(isFriendly('Hi ' + w + '!'), w).toBe(false)
      expect(isFriendly(w + ' party'), w).toBe(false)
    }
    const accent: Record<string, string> = { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú' }
    for (const w of BLOCKED_TERMS) {
      const accented = w.replace(/[aeiou]/, (v) => accent[v])
      expect(accented, w).not.toBe(w)
      expect(isFriendly(accented), accented).toBe(false)
    }
  })

  it('refuses plurals of every listed term', () => {
    for (const w of BLOCKED_TERMS) {
      expect(isFriendly(w + 's'), w + 's').toBe(false)
      expect(isFriendly('Hi ' + w.toUpperCase() + 'S!'), w).toBe(false)
    }
    expect(isFriendly('Trannies welcome?')).toBe(false) // an -ies plural, listed by itself
  })

  it('passes real names and places', () => {
    for (const n of ['Dick', 'Dick Turpin', 'Fanny', 'Cummings', 'Scunthorpe', 'Penistone', 'Sussex', 'Middlesex', 'Essex', 'Shitterton', 'Twatt', 'Clitheroe', 'Cockburn', 'Hancock', 'Arsenal', 'Bastia', 'Assisi', 'Spicer', 'Kike', 'a chink of light', 'Pakistan', 'Retardant', 'Dyke', 'Bloody', 'Crap']) {
      expect(isFriendly(n), n).toBe(true)
    }
  })

  it('passes ordinary text', () => {
    for (const n of ['', 'Crisps', 'Bohemian Rhapsody', 'Ed Sheeran', '🎉🥳']) {
      expect(isFriendly(n), n).toBe(true)
    }
  })

  it('exports the message', () => {
    expect(FRIENDLY_MESSAGE).toBe('Please keep it friendly')
  })
})
