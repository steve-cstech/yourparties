import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  STASH_KEY,
  STASH_MAX_AGE_MS,
  buildStash,
  parseStash,
  serialiseStash,
} from '@/lib/create-form-stash'

const NOW = 1_800_000_000_000

const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) })

describe('buildStash', () => {
  it('takes the typed text, the chosen template and the zone', () => {
    const s = buildStash(
      form({
        title: 'Garden night',
        host_name: 'Sam',
        starts_at: '2026-12-20T19:00',
        location_text: 'Bristol',
        headcount_est: '20',
        vibe: 'Chill',
        template_key: 'house_party',
        time_zone: 'Europe/Madrid',
      }),
      { voting: false, dates: [] },
    )
    expect(s).toMatchObject({
      title: 'Garden night',
      host_name: 'Sam',
      starts_at: '2026-12-20T19:00',
      location_text: 'Bristol',
      headcount_est: '20',
      vibe: 'Chill',
      time_zone: 'Europe/Madrid',
    })
    expect(s?.template_key).toBe('house_party')
  })

  it('never takes the hidden fields, the Turnstile token or anything unknown', () => {
    const s = buildStash(
      form({
        title: 'x',
        from: 'abcd2345',
        via: 'pass_on',
        ref: 'google.com',
        'cf-turnstile-response': 'tok',
        show_on_previous: 'true',
        date_options: 'a,b',
      }),
      { voting: false, dates: [] },
    )
    expect(Object.keys(s ?? {}).sort()).toEqual(['title'])
  })

  it('is null when nothing was typed', () => {
    expect(buildStash(form({ title: '', vibe: '  ' }), { voting: false, dates: ['', ''] })).toBeNull()
  })

  it('keeps the date rows only while voting, and only the filled ones', () => {
    const s = buildStash(form({ title: 'x' }), { voting: true, dates: ['2026-12-20T19:00', '', '2026-12-21T19:00'] })
    expect(s?.voting).toBe(true)
    expect(s?.dates).toEqual(['2026-12-20T19:00', '2026-12-21T19:00'])
    const off = buildStash(form({ title: 'x' }), { voting: false, dates: ['2026-12-20T19:00'] })
    expect(off?.voting).toBeUndefined()
    expect(off?.dates).toBeUndefined()
  })

  it('cuts every value to its field’s limit', () => {
    const s = buildStash(form({ title: 'a'.repeat(500), headcount_est: '9'.repeat(50) }), { voting: false, dates: [] })
    expect(s?.title).toHaveLength(120)
    expect(s?.headcount_est).toHaveLength(10)
  })

  it('ignores non-string values (a File, say)', () => {
    const s = buildStash({ get: () => new Blob(['x']) }, { voting: false, dates: [] })
    expect(s).toBeNull()
  })
})

describe('serialiseStash and parseStash', () => {
  it('round-trips a stash', () => {
    const raw = serialiseStash({ title: 'Garden night', vibe: 'Chill' }, NOW)
    expect(parseStash(raw, NOW + 1000)).toEqual({ title: 'Garden night', vibe: 'Chill' })
  })

  it('reads nothing from a missing, empty, malformed or non-object value', () => {
    for (const raw of [null, '', '{', 'null', '[]', '"x"', '42']) expect(parseStash(raw, NOW)).toBeNull()
  })

  it('refuses a stash older than its allowance, or from the future', () => {
    const raw = serialiseStash({ title: 'x' }, NOW)
    expect(parseStash(raw, NOW + STASH_MAX_AGE_MS + 1)).toBeNull()
    expect(parseStash(raw, NOW - 60_000)).toBeNull()
    expect(parseStash(JSON.stringify({ v: { title: 'x' } }), NOW)).toBeNull()
  })

  it('refuses an oversized value outright', () => {
    const raw = JSON.stringify({ t: NOW, v: { title: 'x', pad: 'p'.repeat(10_000) } })
    expect(parseStash(raw, NOW)).toBeNull()
  })

  it('keeps only known keys and only strings, cut to length', () => {
    const raw = JSON.stringify({
      t: NOW,
      v: { title: 'ok', host_name: 5, vibe: ['x'], from: 'abcd2345', ref: 'x', location_text: 'b'.repeat(999), __proto__: { title: 'p' } },
    })
    const s = parseStash(raw, NOW)
    expect(s).toEqual({ title: 'ok', location_text: 'b'.repeat(200) })
  })

  it('only takes a template on the list and a zone that is a real zone name', () => {
    const ok = parseStash(JSON.stringify({ t: NOW, v: { title: 't', template_key: 'house_party', time_zone: 'Europe/Madrid' } }), NOW)
    expect(ok).toEqual({ title: 't', template_key: 'house_party', time_zone: 'Europe/Madrid' })
    expect(parseStash(JSON.stringify({ t: NOW, v: { template_key: 'nope', time_zone: '+01:00', title: 'x' } }), NOW)).toEqual({ title: 'x' })
  })

  it('reads the date rows as at most six short strings, and only with voting on', () => {
    const rows = ['2026-12-20T19:00', 'x'.repeat(100), '1', '2', '3', '4', '5']
    const s = parseStash(JSON.stringify({ t: NOW, v: { title: 'x', voting: true, dates: rows } }), NOW)
    expect(s?.voting).toBe(true)
    expect(s?.dates).toEqual(['2026-12-20T19:00', 'x'.repeat(40), '1', '2', '3', '4'])
    expect(parseStash(JSON.stringify({ t: NOW, v: { title: 'x', dates: ['a', 'b'] } }), NOW)).toEqual({ title: 'x' })
    expect(parseStash(JSON.stringify({ t: NOW, v: { title: 'x', voting: 'yes', dates: ['a'] } }), NOW)).toEqual({ title: 'x' })
  })

  it('is null when no usable field is left', () => {
    expect(parseStash(JSON.stringify({ t: NOW, v: { title: '', foo: 'bar' } }), NOW)).toBeNull()
  })
})

describe('the create form wiring', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
  const code = read('src/components/CreatePartyForm.tsx')

  it('uses the one stash key, in sessionStorage only', () => {
    expect(STASH_KEY).toMatch(/^yp_/)
    expect(code).toContain('sessionStorage')
    expect(code).not.toContain('localStorage')
  })

  it('does not stash the hidden fields, the token or the remix inputs', () => {
    const body = code.slice(code.indexOf('const onSubmit'), code.indexOf('return (\n    <form'))
    expect(body).not.toMatch(/turnstile|'from'|'via'|'ref'/)
  })

  it('restores only when the URL names an error, and deletes the key either way', () => {
    expect(code).toMatch(/removeItem\(STASH_KEY\)[\s\S]{0,200}if \(!error\) return/)
    expect(code).toMatch(/parseStash\(/)
  })

  it('the created page clears the stash', () => {
    expect(read('src/app/created/[hostToken]/page.tsx')).toContain('<ClearCreateStash />')
    expect(read('src/components/ClearCreateStash.tsx')).toContain('removeItem(STASH_KEY)')
  })
})
