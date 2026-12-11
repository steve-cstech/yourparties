import type {
  AppAppleNonce,
  AppAttachResult,
  AppConfig,
  AppDeleteResult,
  AppErrorBody,
  AppMe,
  AppCreatedParty,
  AppDevice,
  AppHostLinkParty,
  AppOk,
  AppSessionResult,
  HostView,
  TemplateKey,
} from '../../src/lib/app-api-types'
import { UPLOAD_MAX_LABEL } from '../../src/lib/limits'
import { SITE_URL } from './config'
import { isPartySlug } from './links'
import type { HeldHostLink } from './secure'

// The app's only way to the server: /api/app/v1, with capabilities in headers
// (Authorization: Bearer <session>, X-Host-Token: <host link>). Never cookies, and
// never a Supabase client. Errors carry the server's code and readable message.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues?: AppErrorBody['issues'],
  ) {
    super(message)
  }
}

export interface Capability {
  session?: string | null
  hostToken?: string
}

interface CallOptions extends Capability {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  /** Multipart body; mutually exclusive with `body`. No content-type is set, so fetch adds the boundary. */
  form?: FormData
}

/** The server refused the bearer as expired (not a bad link, not a missing sign-in). */
export const isSessionExpired = (err: unknown): boolean =>
  err instanceof ApiError && err.status === 401 && err.code === 'session_expired'

export const NOT_YOURS = "You can't manage this party on this phone. Open its host link here."
export const SIGN_IN_AGAIN = 'Your sign-in has expired. Sign in again.'
export const SOMETHING_WRONG = 'Something went wrong. Please try again.'
export const NOT_RECOGNISED = "We don't recognise that link"

// A thrown error's message for a screen managing a party: an expired sign-in asks
// to sign in again, any other 401/403 means this phone can't manage it.
export function describeError(err: unknown): string {
  if (!(err instanceof ApiError)) return SOMETHING_WRONG
  if (isSessionExpired(err)) return err.message || SIGN_IN_AGAIN
  return err.status === 401 || err.status === 403 ? NOT_YOURS : err.message
}

export type CreatePartyBody = {
  title: string
  template_key: TemplateKey
  starts_at?: string
  // The IANA zone `starts_at` and `date_options` are typed in: the phone's own. An older
  // server's strict schema refuses the key, so the server ships first.
  time_zone?: string
  location_text?: string
  headcount_est?: string
  vibe?: string
  from?: string
  // "Find the date": two to six wall-clock dates ("YYYY-MM-DDTHH:mm"), comma-joined,
  // for guests to vote on. Sent instead of starts_at; an older server refuses the key.
  date_options?: string
}

export type ShareChannel = 'copy' | 'whatsapp' | 'share_sheet' | 'qr'
// What was shared, when it isn't the plain invite: 'pass_on' is the "Pass it on" message.
export type ShareSurface = 'pass_on'

export type HostFields = Record<string, string | undefined>

export type HostOpPath =
  | 'details'
  | 'payment'
  | 'guest-list'
  | 'remind'
  | 'items'
  | 'items/icon'
  | 'items/remove'
  // Have we got enough?: an item's amount and rule ({item_id, qty_needed, per_guests}
  // — 'none' clears the rule), the card's two answers ({} / {item_ids: comma-joined}),
  // and a food need's item ({need}).
  | 'items/qty'
  | 'items/enough'
  | 'items/keep'
  | 'items/food'
  | 'announcements'
  | 'announcements/delete'
  | 'claims/delete'
  | 'claims/reassign'
  | 'songs/delete'
  | 'rsvps/delete'
  | 'guests/remove'
  | 'photos/delete'
  | 'cover/remove'
  // Your turn next: passing the party on ({pass_on: 'true'|'false'}), the next
  // party's link on this one's page, removed for good ({next_slug}; answers a
  // notice), and, on a party picked up from another, whether that one's page links
  // here ({show_on_previous: 'true'|'false'}).
  | 'pass-on'
  | 'next-party/hide'
  | 'show-on-previous'
  // Find the date: offer one more date ({starts_at: wall-clock}), take one off
  // ({option_id}; its votes go with it), fix the party's date from one ({option_id}),
  // and put a picked date back to the vote ({}). A voter is removed through
  // 'guests/remove' with {vote_id}.
  | 'dates'
  | 'dates/remove'
  | 'dates/pick'
  | 'dates/reopen'

export type ReportReason = 'spam' | 'harassment' | 'safety' | 'other'
export interface ReportBody {
  reason: ReportReason
  detail?: string
  photo_id?: string
}

export interface DeviceBody {
  expo_push_token: string
  platform: 'ios' | 'android'
}

// A picked, shrunk cover. The app's fetch is expo/fetch (SDK 58), which builds a
// multipart part only from a string, a Blob or an object with bytes(): React
// Native's bare {uri, name, type} makes it throw before any request goes out
// (seen as "Couldn't reach YourParties"). So the part carries bytes(), and keeps
// the uri for React Native's own fetch (EXPO_PUBLIC_USE_RN_FETCH).
export interface CoverFile {
  uri: string
  name: string
  type: 'image/jpeg'
  bytes: () => Promise<Uint8Array>
}

export interface AppleSignInBody {
  identityToken: string
  authorizationCode: string
  nonce: string
  fullName: { givenName: string | null; familyName: string | null } | null
}

export function createApi(baseUrl: string = SITE_URL, fetchImpl: typeof fetch = (...args) => fetch(...args)) {
  // Told the session a call sent when the server says it has expired, before the
  // error is thrown, so every caller signs out the same way (SessionProvider wires it).
  let sessionExpired: ((sentSession: string) => Promise<void>) | null = null

  async function call<T>(path: string, opts: CallOptions = {}): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' }
    if (opts.body !== undefined) headers['content-type'] = 'application/json'
    if (opts.session) headers.authorization = `Bearer ${opts.session}`
    if (opts.hostToken) headers['x-host-token'] = opts.hostToken
    let res: Response
    try {
      res = await fetchImpl(`${baseUrl}/api/app/v1${path}`, {
        method: opts.method ?? (opts.body === undefined && !opts.form ? 'GET' : 'POST'),
        headers,
        body: opts.form ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
      })
    } catch {
      throw new ApiError(0, 'network', "Couldn't reach YourParties. Check your connection and try again.")
    }
    const data = (await res.json().catch(() => null)) as unknown
    if (!res.ok) {
      const err = data as Partial<AppErrorBody> | null
      const apiErr = new ApiError(
        res.status,
        typeof err?.error === 'string' ? err.error : 'server_error',
        typeof err?.message === 'string' ? err.message : SOMETHING_WRONG,
        Array.isArray(err?.issues) ? err.issues : undefined,
      )
      if (opts.session && sessionExpired && isSessionExpired(apiErr)) await sessionExpired(opts.session)
      throw apiErr
    }
    return data as T
  }

  // Every call about one party. A slug outside the server's shape is refused here,
  // before any request (and its sign-in) goes out: the backstop under the screens'
  // own check of an address taken from a link.
  async function partyCall<T>(slug: string, rest: string, opts: CallOptions): Promise<T> {
    if (!isPartySlug(slug)) throw new ApiError(400, 'not_a_link', NOT_RECOGNISED)
    return call<T>(`/parties/${slug}${rest}`, opts)
  }

  return {
    /** Installs the session-expired hook; returns its removal. */
    onSessionExpired: (handler: (sentSession: string) => Promise<void>) => {
      sessionExpired = handler
      return () => {
        if (sessionExpired === handler) sessionExpired = null
      }
    },
    config: () => call<AppConfig>('/config'),
    requestEmailLink: (email: string, challenge: string) =>
      call<AppOk>('/auth/email/request', { body: { email, challenge } }),
    confirmEmailLink: (token: string, verifier: string) =>
      call<AppSessionResult>('/auth/email/confirm', { body: { token, verifier } }),
    exchange: (code: string, verifier: string) => call<AppSessionResult>('/auth/exchange', { body: { code, verifier } }),
    appleNonce: () => call<AppAppleNonce>('/auth/apple/nonce', { method: 'POST' }),
    appleSignIn: (body: AppleSignInBody) => call<AppSessionResult>('/auth/apple', { body }),
    signOut: (session: string) => call<AppOk>('/auth/sign-out', { method: 'POST', session }),
    me: (session: string) => call<AppMe>('/me', { session }),
    attach: (session: string, link: HeldHostLink) =>
      call<AppAttachResult>('/me/attach', { session, hostToken: link.hostToken, body: { slug: link.slug } }),
    deleteAccount: (session: string) =>
      call<AppDeleteResult>('/me', { method: 'DELETE', session, body: { confirm: 'DELETE' } }),
    createParty: (body: CreatePartyBody, cap: Capability) => call<AppCreatedParty>('/parties', { ...cap, body }),
    partyByLink: (hostToken: string) => call<AppHostLinkParty>('/parties/by-link', { hostToken }),
    hostView: (slug: string, cap: Capability) => partyCall<HostView>(slug, '/host', { ...cap }),
    deleteParty: (slug: string, cap: Capability) => partyCall<AppOk>(slug, '', { ...cap, method: 'DELETE' }),
    // `surface` only when there is one: an older server's strict schema refuses the key.
    share: (slug: string, channel: ShareChannel, cap: Capability, surface?: ShareSurface) =>
      partyCall<AppOk>(slug, '/share', { ...cap, body: surface ? { channel, surface } : { channel } }),
    hostOp: (slug: string, op: HostOpPath, fields: HostFields, cap: Capability) =>
      partyCall<AppOk>(slug, `/host/${op}`, { ...cap, body: fields }),
    report: (slug: string, body: ReportBody, cap: Capability) =>
      partyCall<AppOk>(slug, '/host/report', { ...cap, body }),
    registerDevice: (session: string, body: DeviceBody) => call<AppDevice>('/devices', { session, body }),
    setDeviceEnabled: (session: string, body: { expo_push_token: string; enabled: boolean }) =>
      call<AppDevice>('/devices', { session, method: 'PATCH', body }),
    setCover: async (slug: string, file: CoverFile, cap: Capability) => {
      const form = new FormData()
      // A file part both fetches can send (see CoverFile).
      form.append('cover', file as unknown as Blob)
      try {
        return await partyCall<AppOk>(slug, '/host/cover', { ...cap, form })
      } catch (e) {
        // Vercel answers an oversized body with a raw 413 page, not our JSON.
        if (e instanceof ApiError && e.status === 413) {
          throw new ApiError(413, 'too_large', `Image is too large (max ${UPLOAD_MAX_LABEL}).`)
        }
        throw e
      }
    },
  }
}

export type Api = ReturnType<typeof createApi>

export const api = createApi()
