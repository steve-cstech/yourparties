import { describe, it, expect } from 'vitest'
import nextConfig from '../../next.config.mjs'

// The protective headers in next.config.mjs, resolved the way Next applies them:
// every rule whose source matches the path, in order, a later rule replacing an
// earlier one's header of the same name.
type Rule = { source: string; headers: { key: string; value: string }[] }

const toRegex = (source: string) =>
  new RegExp(
    '^' +
      source
        .split('/')
        .map((seg) => (seg.endsWith('*') && seg.startsWith(':') ? '.*' : seg.startsWith(':') ? '[^/]+' : seg))
        .join('/')
        // '/:path*' must also match the bare '/'.
        .replace(/\/\.\*$/, '(?:/.*)?') +
      '$',
  )

async function headersFor(path: string): Promise<Record<string, string>> {
  const rules = ((await nextConfig.headers?.()) ?? []) as Rule[]
  const out: Record<string, string> = {}
  for (const r of rules) if (toRegex(r.source).test(path)) for (const h of r.headers) out[h.key] = h.value
  return out
}

describe('security headers', () => {
  it.each(['/', '/create', '/p/abc', '/parties'])('%s: not framable, no sniffing, origin-only referrer', async (path) => {
    expect(await headersFor(path)).toMatchObject({
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    })
  })

  it.each([
    '/p/abc/host/' + 'k'.repeat(43),
    '/created/' + 'k'.repeat(43),
    '/auth/verify',
    '/auth/app-complete',
    '/email/confirm',
    '/unsubscribe',
  ])('%s carries a capability, so it sends no referrer at all', async (path) => {
    const h = await headersFor(path)
    expect(h['Referrer-Policy']).toBe('no-referrer')
    expect(h['X-Frame-Options']).toBe('DENY')
  })
})
