// Where a new host came from: the link's campaign tag (utm_source), else the website
// that sent them. Pure and client-safe (no imports): the landing page and the create
// form work it out in the browser, because the landing page is served from a cached
// copy and only the browser knows the referrer. Carried to /create in the link
// (?ref=), never stored on the device, and logged on party_created as props.ref.

export const SOURCE_PATTERN = /^[a-z0-9.-]{1,40}$/

// Never a source: our own site (a visitor who read /trust before creating), and the
// sign-in providers, which send a host back to us (Apple's form_post, Google's
// redirect) and stay the referrer for the rest of that visit.
const IGNORED_HOSTS = new Set([
  'yourparties.com',
  'localhost',
  '127.0.0.1',
  'appleid.apple.com',
  'accounts.google.com',
])

// The words /admin uses for its own rows (admin_host_sources, 0044). A campaign tagged
// with one would merge into that row unseen, so it reads as no tag.
const RESERVED = new Set(['app', 'assistant', 'direct', 'from-a-party'])

export function normalizeSource(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim().toLowerCase().replace(/[\s_]+/g, '-')
  return SOURCE_PATTERN.test(s) && !RESERVED.has(s) ? s : null
}

function bareHost(host: string): string {
  return host.toLowerCase().replace(/:\d+$/, '').replace(/^www\./, '')
}

export function hostSource(search: string, referrer: string, ownHost: string): string | null {
  // The campaign tag, else a source already carried in the link (?ref=: the landing
  // page passes it to the live example, whose "create your own" passes it on).
  let tag: string | null = null
  try {
    const q = new URLSearchParams(search)
    tag = normalizeSource(q.get('utm_source')) ?? normalizeSource(q.get('ref'))
  } catch {
    tag = null
  }
  if (tag) return tag
  if (!referrer) return null
  let host: string
  try {
    host = bareHost(new URL(referrer).host)
  } catch {
    return null
  }
  if (!host || IGNORED_HOSTS.has(host) || host === bareHost(ownHost)) return null
  return normalizeSource(host)
}

// A same-site link with the source added (or replaced) as ?ref=; unchanged without one.
export function withSource(href: string, source: string | null): string {
  if (!source) return href
  const hashAt = href.indexOf('#')
  const hash = hashAt >= 0 ? href.slice(hashAt) : ''
  const rest = hashAt >= 0 ? href.slice(0, hashAt) : href
  const qAt = rest.indexOf('?')
  const path = qAt >= 0 ? rest.slice(0, qAt) : rest
  const q = new URLSearchParams(qAt >= 0 ? rest.slice(qAt + 1) : '')
  q.set('ref', source)
  return `${path}?${q.toString()}${hash}`
}

// The landing page's links that carry the source: /create (with or without a query)
// and the live example (demoPath, e.g. /p/<slug>). Anything else, null.
export function sourceLinkHref(href: string | null, source: string | null, demoPath: string | null): string | null {
  if (!href || !href.startsWith('/')) return null
  const path = href.split(/[?#]/, 1)[0]
  if (path !== '/create' && (!demoPath || path !== demoPath)) return null
  return withSource(href, source)
}
