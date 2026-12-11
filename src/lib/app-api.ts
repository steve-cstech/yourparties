import 'server-only'
import type { z } from 'zod'
import { clientIp, rateLimit } from './rate-limit'
import { readCapped } from './read-capped'
import { reportError } from './monitoring'
import { resolveSession, type SessionHost, type SignedInHost } from './host-auth'
import { isOriginHostFor, resolveHostCapability, verifyHostBySlug, type HostGuard } from './parties'
import { guestFunnelCounts } from './funnel'
import { APP_BODY_MAX_BYTES, readableIssues } from './validation'
import { UPLOAD_MAX_BYTES, UPLOAD_MAX_LABEL } from './limits'
import { APP_SECRET_RE } from './app-auth'
import type { AppErrorBody } from './app-api-types'

// The native app's API (/api/app/v1/*) reads capabilities from HEADERS ONLY, never
// cookies: `Authorization: Bearer <session>` (a host_sessions token, the same table
// as the web's yp_session) and `X-Host-Token` (a host link the app holds). With no
// ambient credential, a cross-site browser request can't carry a capability without
// a preflight, and with no CORS headers the preflight fails.
// test/unit/app-api-no-cookies.test.ts fails if anything under src/app/api/app/**
// (or this file) reaches for a cookie.
//
// The API is additive only, like migrations: old app builds stay in the wild.

/** The oldest app version the API still serves; the app asks the user to update below it. */
export const APP_MIN_VERSION = '0.1.0'

const MINUTE = 60 * 1000

export class AppApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: { retryAfter?: number; issues?: { field: string; message: string }[] } = {},
  ) {
    super(message)
  }
}

const NO_STORE = { 'Cache-Control': 'no-store' }

export function appJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE })
}

function errorResponse(e: AppApiError): Response {
  const headers: Record<string, string> = { ...NO_STORE }
  if (e.extra.retryAfter) headers['Retry-After'] = String(e.extra.retryAfter)
  const body: AppErrorBody = e.extra.issues
    ? { error: e.code, message: e.message, issues: e.extra.issues }
    : { error: e.code, message: e.message }
  return Response.json(body, { status: e.status, headers })
}

// `message` is for a limit that doesn't clear in a minute (the sign-in email budget):
// the app shows the server's sentence as sent, released builds included.
export const tooManyRequests = (retryAfter = 60, message = 'Too many tries. Please wait a minute and try again.') =>
  new AppApiError(429, 'rate_limited', message, { retryAfter })

/**
 * Wrap a route handler: a coarse per-IP limit on every request first (it bounds
 * database load and 401 probing; it isn't a security control, since every secret is
 * 256 bits), then the handler. An AppApiError becomes its JSON response; anything
 * else is reported and becomes a generic 500, so database detail never reaches the app.
 */
export function appRoute<C>(handler: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      if (!(await rateLimit(`app-api:${await clientIp()}`, 300, MINUTE))) throw tooManyRequests()
      return await handler(req, ctx)
    } catch (err) {
      if (err instanceof AppApiError) return errorResponse(err)
      reportError('app-api', `${req.method} ${new URL(req.url).pathname} failed`, { err, throttle: 'app-api:unexpected' })
      return errorResponse(new AppApiError(500, 'server_error', 'Something went wrong. Please try again.'))
    }
  }
}

/**
 * Parse a JSON body against one of the strict schemas in validation.ts. Not JSON →
 * 415 (which also keeps every browser cross-origin call preflighted); over the cap →
 * 413, unread when Content-Length is honest; unparseable → 400; schema errors → 400
 * with field-by-field issues.
 */
export async function readJson<S extends z.ZodType>(req: Request, schema: S, max = APP_BODY_MAX_BYTES): Promise<z.infer<S>> {
  const contentType = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (contentType !== 'application/json') {
    throw new AppApiError(415, 'unsupported_media_type', 'Send the body as JSON.')
  }
  const tooLarge = new AppApiError(413, 'too_large', 'The request is too large.')
  if (Number(req.headers.get('content-length') ?? 0) > max) throw tooLarge
  const raw = await readCapped(req, max)
  if (raw === null) throw tooLarge
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    throw new AppApiError(400, 'invalid_json', 'The request body is not valid JSON.')
  }
  const parsed = schema.safeParse(json)
  if (!parsed.success) {
    throw new AppApiError(400, 'invalid_request', 'Some fields need fixing.', { issues: readableIssues(parsed.error) })
  }
  return parsed.data
}

/**
 * Parse a multipart body (the cover upload). Not multipart → 415; a Content-Length
 * over the cap → 413 before the body is read; an unparseable body → 400. With no
 * Content-Length the body is bounded by Vercel's 4.5 MB request cap, and
 * prepareUpload re-checks the file's size.
 */
export async function readMultipart(req: Request, max: number = UPLOAD_MAX_BYTES + 64 * 1024): Promise<FormData> {
  const contentType = (req.headers.get('content-type') ?? '').trim().toLowerCase()
  if (!contentType.startsWith('multipart/form-data')) {
    throw new AppApiError(415, 'unsupported_media_type', 'Send the image as multipart/form-data.')
  }
  if (Number(req.headers.get('content-length') ?? 0) > max) {
    throw new AppApiError(413, 'too_large', `Image is too large (max ${UPLOAD_MAX_LABEL}).`)
  }
  try {
    return await req.formData()
  } catch {
    throw new AppApiError(400, 'invalid_request', 'The upload could not be read.')
  }
}

const notSignedIn = () => new AppApiError(401, 'signed_out', 'Please sign in.')
const sessionExpired = () => new AppApiError(401, 'session_expired', 'Your sign-in has expired. Please sign in again.')
const badHostLink = () => new AppApiError(401, 'invalid_host_link', 'That host link is not valid.')

// The raw session from `Authorization: Bearer …`, or null when there's none. A
// header that is present but isn't a 43-character token is a 401 without a lookup.
export function bearerToken(req: Request): string | null {
  const header = req.headers.get('authorization')
  if (header === null) return null
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header.trim())
  if (!match) throw sessionExpired()
  return match[1]
}

// The host behind the bearer session, or null when none was sent. A session that is
// sent but unknown or expired is a 401, so the app knows to sign in again.
export async function bearerHost(req: Request): Promise<SessionHost | null> {
  const raw = bearerToken(req)
  if (!raw) return null
  const host = await resolveSession(raw)
  if (!host) throw sessionExpired()
  return host
}

export async function requireBearerHost(req: Request): Promise<SessionHost> {
  const host = await bearerHost(req)
  if (!host) throw notSignedIn()
  return host
}

// The host link from `X-Host-Token`, or null when there's none. Validated like the
// bearer: wrong shape → 401 before the database is touched.
export function hostTokenHeader(req: Request): string | null {
  const header = req.headers.get('x-host-token')
  if (header === null) return null
  const value = header.trim()
  if (!APP_SECRET_RE.test(value)) throw badHostLink()
  return value
}

/**
 * The header adapter for resolveHostCapability (hostGuard is the cookie one): the
 * X-Host-Token link decides alone when sent; otherwise the bearer session, for
 * parties that account owns. The session is only looked up when no link is sent.
 */
export async function appHostGuard(req: Request, slug: string): Promise<Extract<HostGuard, { ok: true }>> {
  const hostToken = hostTokenHeader(req) ?? ''
  const sessionHost = hostToken ? null : await bearerHost(req)
  const guard = await resolveHostCapability({ slug, hostToken, sessionHost })
  if (!guard.ok) throw new AppApiError(403, 'forbidden', "You can't manage this party.")
  return guard
}

// ---------------------------------------------------------------------------
// Funnel hygiene. The app's equivalent of the yp_host_ cookie is a host link it
// sends for that party, and it maps onto the same pure rules as the cookie does on
// the web (guestFunnelCounts, isOriginHostFor), so the numerator's exclusions keep
// covering the denominator's. Unlike the cookie, which only the server can set, a
// header is anything the caller types, so the link is verified before it counts.
// A host's own visits in the phone's browser are NOT covered: that browser never
// sees the app's link (see "Known trade-offs" in CLAUDE.md).
// ---------------------------------------------------------------------------

export async function appHoldsHostCapability(req: Request, slug: string): Promise<boolean> {
  const token = hostTokenHeader(req)
  return !!token && !!(await verifyHostBySlug(slug, token))
}

export async function appCountsAsGuestFunnel(req: Request, slug: string): Promise<boolean> {
  return guestFunnelCounts(slug, await appHoldsHostCapability(req, slug))
}

export async function appIsOriginHost(
  req: Request,
  fromSlug: string,
  origin: { id: string; owner_id: string | null },
  signedInHost: SignedInHost | null,
): Promise<boolean> {
  return isOriginHostFor(origin, signedInHost, await appHoldsHostCapability(req, fromSlug))
}
