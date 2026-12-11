import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ShareButtons } from '@/components/ShareButtons'

const url = 'https://www.yourparties.com/p/k3v9xq2mwa'
const render = (layout: 'created' | 'default') =>
  renderToStaticMarkup(createElement(ShareButtons, { url, share: { mode: 'host', hostToken: 'x' }, layout }))

// The /created page: a host on a computer has no share sheet, so "Messages" and
// "More…" only copied the link there, and there was no way to email it.
describe('ShareButtons, created layout', () => {
  const html = render('created')

  it('offers email with the invite link in the body', () => {
    expect(html).toMatch(/href="mailto:\?subject=[^"]*&amp;body=[^"]*k3v9xq2mwa"/)
    expect(html).toContain('>Email<')
  })

  it('keeps WhatsApp, Copy and the phone share button', () => {
    expect(html).toContain('>WhatsApp<')
    expect(html).toContain('>Copy<')
    expect(html).toContain('>Share…<')
  })

  it('drops the duplicate share-sheet buttons', () => {
    expect(html).not.toContain('More…')
    expect(html).not.toContain('>Messages<')
  })
})

describe('ShareButtons, default layout (guest page, dashboard) is unchanged', () => {
  it('still offers WhatsApp, Messages and Email', () => {
    const html = render('default')
    expect(html).toContain('>WhatsApp<')
    expect(html).toContain('>Messages<')
    expect(html).toContain('>Email<')
  })
})
