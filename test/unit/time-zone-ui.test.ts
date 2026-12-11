import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { YourTimeNote } from '@/components/YourTimeNote'
import { TimeZoneField } from '@/components/TimeZoneField'

const read = (f: string) => readFileSync(`src/${f}`, 'utf8')

describe('YourTimeNote', () => {
  it('renders nothing on the server, whatever the zone (it reads the viewer’s clock only after load)', () => {
    for (const tz of ['Europe/London', 'Australia/Sydney', null]) {
      expect(renderToString(createElement(YourTimeNote, { startsAt: '2026-07-04T18:00:00.000Z', timeZone: tz }))).toBe('')
    }
    expect(
      renderToString(createElement(YourTimeNote, { startsAt: '2026-07-04T18:00:00.000Z', timeZone: 'Asia/Kolkata', variant: 'vote' })),
    ).toBe('')
  })

  it('sits on the invitation’s when line (both the mobile and desktop facts) and above the vote list, once each', () => {
    const page = read('app/p/[slug]/page.tsx')
    expect(page.match(/<YourTimeNote /g)?.length).toBe(2)
    expect(read('components/DateVote.tsx').match(/<YourTimeNote/g)?.length).toBe(1)
  })
})

describe('TimeZoneField', () => {
  it('says whose clock the typed time is on, with a Change button, and no select until asked', () => {
    const html = renderToString(createElement(TimeZoneField, { zone: 'America/New_York', onChange: () => {} }))
    expect(html).toContain('Times are in New York time')
    expect(html).toContain('Change')
    expect(html).not.toContain('<select')
  })
  it('says UK time for London', () => {
    expect(renderToString(createElement(TimeZoneField, { zone: 'Europe/London', onChange: () => {} }))).toContain('Times are in UK time')
  })
})

describe('the forms post the zone', () => {
  it('the create form posts time_zone (empty without JavaScript) from the browser’s own zone', () => {
    const code = read('components/CreatePartyForm.tsx')
    expect(code).toContain('name="time_zone"')
    expect(code).toContain('Intl.DateTimeFormat().resolvedOptions().timeZone')
  })
  it('host settings post time_zone only once it has changed', () => {
    expect(read('components/HostAdmin.tsx')).toMatch(/zone !== timeZone && <input type="hidden" name="time_zone"/)
  })
})
