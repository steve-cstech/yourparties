import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { TIME_ZONES, zoneGroups, zoneCity } from '@/lib/time-zones'
import { normalizeTimeZone } from '@/lib/datetime'

describe('time-zones list', () => {
  it('every id is a real zone', () => {
    for (const e of TIME_ZONES) expect(normalizeTimeZone(e.id), e.id).not.toBeNull()
  })
  it('has no duplicate ids and a city and region on each', () => {
    expect(new Set(TIME_ZONES.map((e) => e.id)).size).toBe(TIME_ZONES.length)
    for (const e of TIME_ZONES) {
      expect(e.city.length).toBeGreaterThan(0)
      expect(e.region.length).toBeGreaterThan(0)
    }
    expect(TIME_ZONES.length).toBeGreaterThanOrEqual(100)
  })
  it('includes London first', () => {
    expect(TIME_ZONES[0].id).toBe('Europe/London')
  })
  it("adds the device's own zone when it is not listed, and not when it is", () => {
    const withExtra = zoneGroups('Africa/Windhoek')
    expect(withExtra[0]).toMatchObject({ region: 'Your device', zones: [{ id: 'Africa/Windhoek', city: 'Windhoek' }] })
    expect(zoneGroups('Europe/Paris').some((g) => g.region === 'Your device')).toBe(false)
    expect(zoneGroups(null).some((g) => g.region === 'Your device')).toBe(false)
  })
  it('names a city from the id when unlisted', () => {
    expect(zoneCity('America/Port_of_Spain')).toBe('Port of Spain')
  })
  it('has no runtime imports (the app bundles it)', () => {
    expect(readFileSync('src/lib/time-zones.ts', 'utf8')).not.toMatch(/^\s*import\s/m)
  })
})
