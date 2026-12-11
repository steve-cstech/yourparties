// A Speed Insights event leaves the browser only if its address is the landing page or
// /create. The script stays loaded after a client-side move to another page, and the
// pages a new host lands on next carry the host link in their PATH, so an event for any
// other address is dropped whole.
import { describe, expect, it } from 'vitest'
import { speedEventFor } from '@/lib/speed-event'

// A stand-in the shape of a host link (43 characters), built so no scanner reads it as a secret.
const TOKEN = 'k'.repeat(20) + 'HOSTLINK' + 'q'.repeat(15)
const event = (url: string) => ({ type: 'vital' as const, url, route: '/create' })

describe('speedEventFor', () => {
  it('passes the landing page and /create, as a full address or a bare path', () => {
    for (const url of ['https://www.yourparties.com/', '/', 'https://www.yourparties.com/create', '/create']) {
      expect(speedEventFor(event(url))).toEqual(event(url))
    }
  })

  it('cuts the query string and the fragment: /create can carry a guest link and a source', () => {
    expect(speedEventFor(event('https://www.yourparties.com/create?from=abc123&ref=news#top'))?.url).toBe(
      'https://www.yourparties.com/create',
    )
    expect(speedEventFor(event('/create?from=abc123'))?.url).toBe('/create')
    expect(speedEventFor(event('/?utm_source=x'))?.url).toBe('/')
  })

  it('drops every other page, above all the ones whose path is a host link', () => {
    for (const url of [
      `https://www.yourparties.com/created/${TOKEN}`,
      `/created/${TOKEN}`,
      `https://www.yourparties.com/p/abc123/host/${TOKEN}`,
      `/p/abc123/host/${TOKEN}`,
      '/p/abc123/host',
      '/p/abc123',
      '/signin',
      '/parties',
      '/create/',
      '/created',
    ]) {
      expect(speedEventFor(event(url)), url).toBeNull()
    }
  })

  it('drops an address it cannot read rather than sending it', () => {
    expect(speedEventFor(event('http://[bad'))).toBeNull()
    expect(speedEventFor(event(''))).toBeNull()
    expect(speedEventFor(event('create'))).toBeNull()
    expect(speedEventFor(event('//create'))).toBeNull()
  })

  it('sends the address it checked, never the raw one: dot segments and userinfo cannot ride along', () => {
    expect(speedEventFor(event(`/created/${TOKEN}/../../create`))?.url).toBe('/create')
    expect(speedEventFor(event(`https://www.yourparties.com/created/${TOKEN}/../../create?x=1`))?.url).toBe(
      'https://www.yourparties.com/create',
    )
    expect(speedEventFor(event(`https://${TOKEN}@www.yourparties.com/create`))?.url).toBe(
      'https://www.yourparties.com/create',
    )
    expect(speedEventFor(event('https://www.yourparties.com'))?.url).toBe('https://www.yourparties.com/')
  })

  it('keeps the other fields of a passed event', () => {
    expect(speedEventFor({ type: 'vital', url: '/create?x=1', route: '/create' })).toEqual({
      type: 'vital',
      url: '/create',
      route: '/create',
    })
  })
})
