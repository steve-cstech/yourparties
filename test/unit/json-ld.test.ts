import { describe, it, expect } from 'vitest'
import { partyJsonLd } from '@/lib/json-ld'

const party = {
  title: "Sam's 30th",
  starts_at: '2026-11-07T19:00:00+00:00',
  location_text: '12 Example Road',
  host_name: 'Sam',
}

describe('partyJsonLd', () => {
  it('describes the event from guest-safe fields only', () => {
    expect(JSON.parse(partyJsonLd(party, 'https://www.yourparties.com/p/abc'))).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Event',
      name: "Sam's 30th",
      url: 'https://www.yourparties.com/p/abc',
      eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
      startDate: '2026-11-07T19:00:00.000Z',
      location: { '@type': 'Place', name: '12 Example Road' },
      organizer: { '@type': 'Person', name: 'Sam' },
    })
  })

  it('leaves out what the host has not set', () => {
    const ld = JSON.parse(partyJsonLd({ title: 'TBC', starts_at: null, location_text: ' ', host_name: null }, 'u'))
    expect(Object.keys(ld)).toEqual(['@context', '@type', 'name', 'url', 'eventAttendanceMode'])
  })

  it("can't be closed early by a host-typed </script>", () => {
    const out = partyJsonLd({ ...party, title: '</script><script>alert(1)</script>' }, 'u')
    expect(out).not.toContain('<')
    expect(JSON.parse(out).name).toBe('</script><script>alert(1)</script>')
  })
})
