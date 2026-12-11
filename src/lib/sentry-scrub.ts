// What an error report may carry. Pure (no Sentry import), so it's unit-tested.
//
// The SDK's own defaults collect a lot (since 11.x every `dataCollection` switch is
// on: cookies, request headers, the client IP, query strings, local variables), and
// for this app that is not "user details" but capabilities: the host link is in the
// host dashboard's URL and in the yp_host_ cookie, a guest's identity is the yp_g_
// cookie, a session is yp_session or a Bearer header. Anyone who can read the Sentry
// project could act as them. So collection is switched off in SENTRY_DATA_COLLECTION
// and, because the request URL is always attached, every string in the event is
// passed through redactCapabilities before it is sent.

export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [] as never[],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
}

const REDACTED = '[redacted]'

// Path segments that ARE a secret, and the query string (sign-in, confirmation,
// unsubscribe and OAuth links carry their token or code there).
// A Next route placeholder segment (`[hostToken]`, as in a stack frame's
// `app/p/[slug]/host/[hostToken]/page.js`) is a file path, not a secret: redacting it
// would break source-mapped frames and issue grouping on those routes. No minted
// token (base64url) starts with '['.
const SEGMENT = `(?!\\[[^/?#\\s"'\\]]*\\](?:[/?#\\s"']|$))[^/?#\\s"']+`
const SECRET_PATHS: [RegExp, string][] = [
  [new RegExp(`(\\/p\\/[^/?#\\s"']+\\/host\\/)${SEGMENT}`, 'g'), `$1${REDACTED}`],
  [new RegExp(`(\\/created\\/)${SEGMENT}`, 'g'), `$1${REDACTED}`],
]
// A query string on anything URL-like: everything after '?' up to whitespace/quote.
// The path part stops at each '/', so a long run of slashes with no '?' (the URL is
// the requester's) costs linear time, not quadratic.
const QUERY = /(\/[^/?\s"']*)\?[^\s"'#]*/g
// Cookie pairs and bearer tokens that end up inside messages.
const COOKIE_PAIR = /\b(yp_[A-Za-z0-9_-]+)=[^;\s"',]+/g
const BEARER = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi

export function redactCapabilities(s: string): string {
  let out = s
  for (const [re, rep] of SECRET_PATHS) out = out.replace(re, rep)
  return out.replace(QUERY, `$1?${REDACTED}`).replace(COOKIE_PAIR, `$1=${REDACTED}`).replace(BEARER, `$1 ${REDACTED}`)
}

const MAX_DEPTH = 12

function deepRedact(v: unknown, depth: number): unknown {
  if (typeof v === 'string') return redactCapabilities(v)
  if (depth > MAX_DEPTH || v === null || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map((x) => deepRedact(x, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = deepRedact(x, depth + 1)
  return out
}

/**
 * Sentry's beforeSend: drop the request's cookies, headers, query string, body and
 * environment and the user outright (whatever the SDK version's defaults), then
 * redact capability links and tokens from every remaining string.
 */
export function scrubEvent<E extends object>(event: E): E {
  const e = { ...event } as Record<string, unknown>
  if (e.request && typeof e.request === 'object') {
    const { cookies: _c, headers: _h, query_string: _q, data: _d, env: _e, ...rest } = e.request as Record<string, unknown>
    e.request = rest
  }
  delete e.user
  return deepRedact(e, 0) as E
}

/** The privacy half of Sentry.init's options, spread in by instrumentation.ts. */
export const SENTRY_PRIVACY_OPTIONS = {
  dataCollection: SENTRY_DATA_COLLECTION,
  beforeSend: <E extends object>(event: E) => scrubEvent(event),
  beforeBreadcrumb: <C extends object>(crumb: C) => scrubEvent(crumb),
}
