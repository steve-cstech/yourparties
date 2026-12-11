import 'server-only'
import { createHmac } from 'node:crypto'
import {
  createLocalJWKSet,
  createRemoteJWKSet,
  decodeJwt,
  importPKCS8,
  SignJWT,
  jwtVerify,
  type JSONWebKeySet,
} from 'jose'
import { supabaseServer } from './supabase-server'
import { constantTimeEqual } from './parties'
import { normaliseEmail, type SignedInHost } from './host-auth'

// Optional host accounts, reached a second and third way: Google and Apple
// sign-in. This mirrors the Spotify export's OAuth machinery (authorize URL
// built server-side, a signed single-use state cookie, constant-time state
// check, a route-handler callback that derives everything server-side) and the
// emailed-link account system (the same `hosts` table, the same session mint).
// Guests NEVER sign in — this is only ever surfaced on /signin.
//
// Pure pieces (config, URL builders, state, token math, linking) live here so
// they can be unit/integration tested; the thin routes live in
// src/app/auth/oauth/[provider]/{start,callback}/route.ts.

export type SocialProvider = 'google' | 'apple'

// ---------------------------------------------------------------------------
// Config. Each provider is independently inert when its env is unset (the
// button is hidden, the callback refuses to run) — the same fail-inert pattern
// as Spotify and Turnstile. SOCIAL_SIGNIN_DISABLED=1 is an emergency kill-switch.
// ---------------------------------------------------------------------------

export function socialSigninEnabled(): boolean {
  return process.env.SOCIAL_SIGNIN_DISABLED !== '1'
}

export function googleEnabled(): boolean {
  return (
    socialSigninEnabled() &&
    !!process.env.GOOGLE_CLIENT_ID &&
    !!process.env.GOOGLE_CLIENT_SECRET &&
    !!process.env.GOOGLE_REDIRECT_URI
  )
}

export function appleEnabled(): boolean {
  return (
    socialSigninEnabled() &&
    !!process.env.APPLE_TEAM_ID &&
    !!process.env.APPLE_KEY_ID &&
    !!process.env.APPLE_CLIENT_ID &&
    // Decodability, not mere presence: a malformed key keeps the provider inert
    // (hidden button, refused callback) — the same fail-inert rule as an unset one.
    !!applePrivateKeyPem() &&
    !!process.env.APPLE_REDIRECT_URI
  )
}

// Native Sign in with Apple in the iOS app. Its tokens are issued to the app's
// bundle ID, not the web Services ID, so it needs the signing key but neither the
// Services ID nor the web redirect URI.
export function appleNativeEnabled(): boolean {
  return (
    socialSigninEnabled() &&
    !!process.env.APPLE_TEAM_ID &&
    !!process.env.APPLE_KEY_ID &&
    !!process.env.APPLE_BUNDLE_ID &&
    !!applePrivateKeyPem()
  )
}

export function isSocialProvider(value: string): value is SocialProvider {
  return value === 'google' || value === 'apple'
}

export function socialProviderEnabled(provider: SocialProvider): boolean {
  return provider === 'google' ? googleEnabled() : appleEnabled()
}

interface GoogleConfig {
  clientId: string
  clientSecret: string
  redirectUri: string
}

export function googleConfig(): GoogleConfig {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  // Single source of truth for redirect_uri — copied BYTE-FOR-BYTE into the
  // Google Cloud Console's authorized redirect URIs (the Spotify lesson: never
  // derive it from NEXT_PUBLIC_SITE_URL; a host/slash mismatch is a hard error).
  const redirectUri = process.env.GOOGLE_REDIRECT_URI
  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(
      'Missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REDIRECT_URI (server env). See .env.example.',
    )
  }
  return { clientId, clientSecret, redirectUri }
}

interface AppleConfig {
  teamId: string
  keyId: string
  clientId: string // the Services ID (web client_id) — NOT an App ID
  redirectUri: string
  privateKey: string // the .p8 PEM
}

export function appleConfig(): AppleConfig {
  const teamId = process.env.APPLE_TEAM_ID
  const keyId = process.env.APPLE_KEY_ID
  const clientId = process.env.APPLE_CLIENT_ID
  const redirectUri = process.env.APPLE_REDIRECT_URI
  const privateKey = applePrivateKeyPem()
  if (!teamId || !keyId || !clientId || !redirectUri || !privateKey) {
    if (!teamId || !keyId || !clientId || !redirectUri) {
      throw new Error(
        'Missing APPLE_TEAM_ID / APPLE_KEY_ID / APPLE_CLIENT_ID / APPLE_REDIRECT_URI (server env). See .env.example.',
      )
    }
    // Present but not decodable — say so, or the operator debugs dotenv instead
    // of the encoding.
    throw new Error(
      process.env.APPLE_PRIVATE_KEY
        ? 'APPLE_PRIVATE_KEY is set but is neither a base64-encoded nor a raw PEM key. Re-copy it: base64 -i AuthKey_XXXXXXXXXX.p8'
        : 'Missing APPLE_PRIVATE_KEY (server env). See .env.example.',
    )
  }
  return { teamId, keyId, clientId, redirectUri, privateKey }
}

// What signing a client secret needs, for either client: the web Services ID or
// the app's bundle ID.
function appleSigningConfig(): { teamId: string; keyId: string; privateKey: string } {
  const teamId = process.env.APPLE_TEAM_ID
  const keyId = process.env.APPLE_KEY_ID
  const privateKey = applePrivateKeyPem()
  if (!teamId || !keyId || !privateKey) {
    throw new Error('Missing or undecodable APPLE_TEAM_ID / APPLE_KEY_ID / APPLE_PRIVATE_KEY (server env). See .env.example.')
  }
  return { teamId, keyId, privateKey }
}

export function appleBundleId(): string {
  const bundleId = process.env.APPLE_BUNDLE_ID
  if (!bundleId) throw new Error('Missing APPLE_BUNDLE_ID (server env). See .env.example.')
  return bundleId
}

// The .p8 key is base64-encoded in env (raw PEM values with real newlines are
// fragile in dotenv files). Forgive a raw PEM too, so pasting either works.
// Memoised on the raw env value (not just computed once) so appleEnabled() —
// called on every anonymous /signin render — doesn't re-decode the key, while
// tests that swap APPLE_PRIVATE_KEY between cases still see fresh results.
let applePemCache: { raw: string; pem: string | null } | null = null
function applePrivateKeyPem(): string | null {
  const raw = process.env.APPLE_PRIVATE_KEY
  if (!raw) return null
  if (applePemCache?.raw === raw) return applePemCache.pem
  const trimmed = raw.trim()
  let pem: string | null
  if (trimmed.startsWith('-----BEGIN')) {
    pem = trimmed
  } else {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8')
    pem = decoded.startsWith('-----BEGIN') ? decoded : null
  }
  applePemCache = { raw, pem }
  return pem
}

// ---------------------------------------------------------------------------
// Authorize URLs. Both flows are plain redirect flows: the /signin buttons are
// anchors, so no provider SDK or client JS ever ships.
// ---------------------------------------------------------------------------

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
const APPLE_ISSUER = 'https://appleid.apple.com'
const APPLE_AUTH_URL = `${APPLE_ISSUER}/auth/authorize`
const APPLE_TOKEN_URL = `${APPLE_ISSUER}/auth/token`
const APPLE_JWKS_URL = `${APPLE_ISSUER}/auth/keys`
const APPLE_REVOKE_URL = `${APPLE_ISSUER}/auth/revoke`

export function googleAuthorizeUrl(csrf: string, nonce: string): string {
  const { clientId, redirectUri } = googleConfig()
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email',
    state: csrf,
    nonce,
    // Show the account chooser even when the browser has one signed-in Google
    // account, so "use my other Google account" stays a real choice.
    prompt: 'select_account',
  })
  return `${GOOGLE_AUTH_URL}?${params.toString()}`
}

export function appleAuthorizeUrl(csrf: string, nonce: string): string {
  const { clientId, redirectUri } = appleConfig()
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'name email',
    response_mode: 'form_post', // Apple POSTs code + state (and first-time name) to the callback
    state: csrf,
    // Apple echoes it inside the id_token (nonce_supported), checked by verifyAppleIdToken.
    nonce,
  })
  return `${APPLE_AUTH_URL}?${params.toString()}`
}

// ---------------------------------------------------------------------------
// Signed CSRF state cookie ({provider, csrf, nonce, next, exp}) — the same
// construction as the Spotify export's OAUTH_COOKIE: base64url body + HMAC.
// ---------------------------------------------------------------------------

export const OAUTH_STATE_COOKIE = 'yp_oauth_state'
export const OAUTH_STATE_TTL_SECONDS = 10 * 60

export interface SocialOauthState {
  provider: SocialProvider
  csrf: string // the `state` param — compared constant-time at the callback
  nonce: string // OIDC nonce, echoed inside the id_token by both providers
  next: string // post-sign-in path, validated at mint time
  exp: number // ms since epoch
  // Set when the native app started the flow: its device challenge. The callback
  // then hands a code bound to it back to the app instead of setting yp_session.
  app?: string
}

const APP_CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/

// HMAC key for the state cookie. Conscious key-reuse (the Spotify state uses
// SPOTIFY_CLIENT_SECRET the same way): the cookie is short-lived CSRF binding,
// server-only, and a leaked secret key would already be game over. The dev
// fallback is only reachable when the server env is entirely unset — an install
// where nothing works anyway.
function stateKey(): string {
  return process.env.OAUTH_STATE_SECRET || process.env.SUPABASE_SECRET_KEY || 'yp-local-dev-state-key'
}

function stateSignature(body: string): string {
  return createHmac('sha256', stateKey()).update(body).digest('hex')
}

export function signState(payload: SocialOauthState): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${body}.${stateSignature(body)}`
}

// Verify signature (constant-time), shape, and expiry. Returns the payload or
// null — the caller separately checks query.state === payload.csrf.
export function verifyState(value: string, now = Date.now()): SocialOauthState | null {
  const dot = value.lastIndexOf('.')
  if (dot <= 0) return null
  const body = value.slice(0, dot)
  const sig = value.slice(dot + 1)
  if (!constantTimeEqual(sig, stateSignature(body))) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  const p = parsed as Partial<SocialOauthState> | null
  if (
    !p ||
    !isSocialProvider(String(p.provider ?? '')) ||
    typeof p.csrf !== 'string' ||
    typeof p.nonce !== 'string' ||
    typeof p.next !== 'string' ||
    typeof p.exp !== 'number' ||
    (p.app !== undefined && (typeof p.app !== 'string' || !APP_CHALLENGE_RE.test(p.app)))
  ) {
    return null
  }
  if (p.exp < now) return null
  // The guard above proved the provider value, so this cast is honest.
  const state: SocialOauthState = { provider: p.provider as SocialProvider, csrf: p.csrf, nonce: p.nonce, next: p.next, exp: p.exp }
  if (p.app !== undefined) state.app = p.app
  return state
}

// Post-sign-in redirect target: only ever a same-origin relative path. It must
// start with '/', must not be protocol-relative ('//'), and carries no
// whitespace or backslashes — anything else (including 'https://evil' and
// 'javascript:…') falls back to /parties. Validated when the state cookie is
// minted; the callback then reads it back from the SIGNED cookie, never from
// the callback URL.
export function safeNextPath(input: string | null | undefined): string {
  if (typeof input !== 'string') return '/parties'
  const s = input.trim()
  if (!s.startsWith('/') || s.startsWith('//') || s.includes('\\') || /\s/.test(s) || s.length > 200) {
    return '/parties'
  }
  return s
}

// ---------------------------------------------------------------------------
// Code → id_token exchanges (server-to-provider over TLS). The id_token is
// received from that direct call, not from the browser — JWKS verification
// below is defense-in-depth (iss/aud/exp pinning, key rotation) on top of it.
// ---------------------------------------------------------------------------

export type FetchLike = typeof fetch

export async function exchangeGoogleCode(code: string, f: FetchLike = fetch): Promise<string> {
  const { clientId, clientSecret, redirectUri } = googleConfig()
  const res = await f(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }).toString(),
  })
  if (!res.ok) throw new Error(`google token exchange failed (${res.status})`)
  const data = (await res.json()) as { id_token?: string }
  if (!data.id_token) throw new Error('google token exchange: no id_token')
  return data.id_token
}

// Apple's client "secret" is itself a JWT (ES256) signed with the Sign in with
// Apple key. Apple caps its validity at 6 months for caching strategies; we
// mint a fresh one per exchange with a short TTL — simpler, and always valid.
// `clientId` is its subject, and must be the client the code or token belongs to:
// the web Services ID (appleConfig().clientId) or, for the native app, the bundle ID.
export const APPLE_CLIENT_SECRET_TTL_SECONDS = 5 * 60

export async function appleClientSecret(
  clientId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<string> {
  const { teamId, keyId, privateKey } = appleSigningConfig()
  const key = await importPKCS8(privateKey, 'ES256')
  return await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: keyId })
    .setIssuer(teamId)
    .setSubject(clientId)
    .setAudience(APPLE_ISSUER)
    .setIssuedAt(nowSeconds)
    .setExpirationTime(nowSeconds + APPLE_CLIENT_SECRET_TTL_SECONDS)
    .sign(key)
}

export interface AppleTokens {
  idToken: string
  // Kept so account deletion can revoke it (TN3194). Null if Apple sent none.
  refreshToken: string | null
  // The client the tokens were issued to: revoking must use the same one.
  clientId: string
}

// The web flow's code belongs to the Services ID and its redirect URI. The native
// app's belongs to the bundle ID, with no redirect URI: pass { native: true }.
export async function exchangeAppleCode(
  code: string,
  f: FetchLike = fetch,
  opts: { native?: boolean } = {},
): Promise<AppleTokens> {
  const web = opts.native ? null : appleConfig()
  const clientId = web ? web.clientId : appleBundleId()
  const params = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: await appleClientSecret(clientId),
    grant_type: 'authorization_code',
  })
  if (web) params.set('redirect_uri', web.redirectUri)
  const res = await f(APPLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  })
  if (!res.ok) throw new Error(`apple token exchange failed (${res.status})`)
  const data = (await res.json()) as { id_token?: string; refresh_token?: string }
  if (!data.id_token) throw new Error('apple token exchange: no id_token')
  const refreshToken = typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : null
  return { idToken: data.id_token, refreshToken, clientId }
}

// Remember the latest refresh token for this Apple identity, so deleting the
// account can revoke it. Every code exchange issues a new one, so this runs on
// every Apple sign-in, not only the first. Matched by (provider, sub), the
// identity's unique key; a no-op if signInWithIdentity didn't link one.
export async function storeAppleRevokeToken(
  providerAccountId: string,
  refreshToken: string,
  clientId: string,
): Promise<void> {
  const { error } = await supabaseServer()
    .from('host_identities')
    .update({ revoke_token: refreshToken, revoke_client_id: clientId })
    .eq('provider', 'apple')
    .eq('provider_account_id', providerAccountId)
  if (error) throw new Error('storeAppleRevokeToken: ' + error.message)
}

// Revoke a stored refresh token (TN3194), with a client secret signed for the
// client it was issued to. Throws on any failure; deleteAccount logs it and
// carries on, falling back to the manual path.
export async function revokeAppleToken(token: string, clientId: string, f: FetchLike = fetch): Promise<void> {
  const res = await f(APPLE_REVOKE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: await appleClientSecret(clientId),
      token,
      token_type_hint: 'refresh_token',
    }).toString(),
  })
  if (!res.ok) throw new Error(`apple token revoke failed (${res.status})`)
}

// ---------------------------------------------------------------------------
// id_token verification. The `jwks` override is test-only: unit tests sign
// tokens with a locally generated key and pass its public JWK set.
// ---------------------------------------------------------------------------

export interface SocialIdentity {
  provider: SocialProvider
  providerAccountId: string // the `sub` claim — stable per provider account
  email: string | null // normalised; null when the provider didn't send one
  emailVerified: boolean
  // What a not-yet-linked identity may do with its email (security check
  // 2026-11-21, S3). A provider says email_verified for any address it checked once —
  // including an old work mailbox or a lapsed domain someone else now holds — but it
  // is only the authority for the addresses it runs: Google for Gmail and a Workspace
  // domain (`hd`), Apple for iCloud addresses and its private relay.
  //  - mayJoinExisting: attach to an account that already exists for the address.
  //    Only when the provider is the authority.
  //  - mayCreate: make a new account for it. Google only when it's the authority —
  //    otherwise someone who once held the address could create the account before
  //    its real owner, who would then land in it by email link with the stranger's
  //    Google still linked. Apple always (decided 2026-11-21: Apple IDs with a Gmail
  //    or work address are common, and the app must offer Sign in with Apple), so
  //    that narrower trick stays open for Apple.
  mayJoinExisting: boolean
  mayCreate: boolean
  name: string | null // Apple's one-shot first sign-in name
}

// Thrown when a provider identity may not act on its email (see mayJoinExisting /
// mayCreate). 'existing': an account exists for the address and the provider isn't
// its authority. 'not_authority': Google for an address it doesn't run. Either way
// the person uses an email link instead; the callback says which.
export class EmailLinkRequiredError extends Error {
  constructor(readonly reason: 'existing' | 'not_authority') {
    super(`signInWithIdentity: email link required (${reason})`)
    this.name = 'EmailLinkRequiredError'
  }
}

const GOOGLE_OWNED_DOMAINS = new Set(['gmail.com', 'googlemail.com'])
const APPLE_OWNED_DOMAINS = new Set(['icloud.com', 'me.com', 'mac.com', 'privaterelay.appleid.com'])
const domainOf = (email: string | null) => email?.split('@')[1] ?? ''

type RemoteJwks = Awaited<ReturnType<typeof createRemoteJWKSet>>
const remoteJwks = new Map<SocialProvider, RemoteJwks>()

function keyResolver(
  provider: SocialProvider,
  override?: JSONWebKeySet,
): Parameters<typeof jwtVerify>[1] {
  if (override) return createLocalJWKSet(override)
  let keys = remoteJwks.get(provider)
  if (!keys) {
    keys = createRemoteJWKSet(new URL(provider === 'google' ? GOOGLE_JWKS_URL : APPLE_JWKS_URL))
    remoteJwks.set(provider, keys)
  }
  return keys
}

export async function verifyGoogleIdToken(
  idToken: string,
  expectedNonce: string,
  jwks?: JSONWebKeySet,
): Promise<SocialIdentity> {
  const { clientId } = googleConfig()
  const { payload } = await jwtVerify(idToken, keyResolver('google', jwks), {
    algorithms: ['RS256'],
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    audience: clientId,
  })
  const sub = typeof payload.sub === 'string' ? payload.sub : ''
  if (!sub) throw new Error('google id_token: missing sub')
  // Replay binding: the nonce went out with the authorize request and must
  // come back inside the token (we minted it in the signed state cookie).
  // Constant-time like every other secret comparison in the flow.
  if (typeof payload.nonce !== 'string' || !constantTimeEqual(payload.nonce, expectedNonce)) {
    throw new Error('google id_token: nonce mismatch')
  }
  const email = typeof payload.email === 'string' ? normaliseEmail(payload.email) : null
  // Google only ever provides verified emails, but this is the branch the
  // linking policy below refuses to act on — check it, never assume it.
  const emailVerified = payload.email_verified === true
  // A Workspace account's `hd` is its Google-managed domain; it must be the
  // address's own domain to count.
  const domain = domainOf(email)
  const hd = typeof payload.hd === 'string' ? payload.hd.toLowerCase() : ''
  const authority = GOOGLE_OWNED_DOMAINS.has(domain) || (hd !== '' && hd === domain)
  return { provider: 'google', providerAccountId: sub, email, emailVerified, mayJoinExisting: authority, mayCreate: authority, name: null }
}

export async function verifyAppleIdToken(
  idToken: string,
  expectedNonce: string,
  jwks?: JSONWebKeySet,
): Promise<SocialIdentity> {
  const { clientId } = appleConfig()
  const { payload } = await jwtVerify(idToken, keyResolver('apple', jwks), {
    algorithms: ['RS256'],
    issuer: [APPLE_ISSUER],
    audience: clientId,
  })
  const sub = typeof payload.sub === 'string' ? payload.sub : ''
  if (!sub) throw new Error('apple id_token: missing sub')
  // Replay binding, as for Google: the nonce from the signed state cookie must
  // come back inside the token. Apple's web flow echoes it unchanged.
  if (typeof payload.nonce !== 'string' || !constantTimeEqual(payload.nonce, expectedNonce)) {
    throw new Error('apple id_token: nonce mismatch')
  }
  const email = typeof payload.email === 'string' ? normaliseEmail(payload.email) : null
  // Apple historically sends email_verified as the STRING "true" — accept both.
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true'
  return { provider: 'apple', providerAccountId: sub, email, emailVerified, mayJoinExisting: APPLE_OWNED_DOMAINS.has(domainOf(email)), mayCreate: true, name: null }
}

// The native app's identity token. Pinned to the bundle ID, while verifyAppleIdToken
// stays pinned to the Services ID, so each door accepts only its own tokens. The
// nonce is the server-minted apple_nonce handoff the app passed to
// signInAsync({ nonce }); Apple echoes it unchanged in the claim, so it's compared
// as sent (constant-time), with no sha256 step on either side.
export async function verifyAppleNativeIdToken(
  idToken: string,
  expectedNonce: string,
  jwks?: JSONWebKeySet,
): Promise<SocialIdentity> {
  const { payload } = await jwtVerify(idToken, keyResolver('apple', jwks), {
    algorithms: ['RS256'],
    issuer: [APPLE_ISSUER],
    audience: appleBundleId(),
  })
  const sub = typeof payload.sub === 'string' ? payload.sub : ''
  if (!sub) throw new Error('apple native id_token: missing sub')
  if (typeof payload.nonce !== 'string' || !constantTimeEqual(payload.nonce, expectedNonce)) {
    throw new Error('apple native id_token: nonce mismatch')
  }
  const email = typeof payload.email === 'string' ? normaliseEmail(payload.email) : null
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true'
  return { provider: 'apple', providerAccountId: sub, email, emailVerified, mayJoinExisting: APPLE_OWNED_DOMAINS.has(domainOf(email)), mayCreate: true, name: null }
}

// The `sub` of an id_token received straight from Apple's token endpoint over TLS
// (exchangeAppleCode), to check it names the same user as the token the app sent.
export function exchangedAppleSub(idToken: string): string | null {
  try {
    const sub = decodeJwt(idToken).sub
    return typeof sub === 'string' && sub ? sub : null
  } catch {
    return null
  }
}

// The app's fullName from expo-apple-authentication, sent on first sign-in only.
export function appleNativeName(fullName: { givenName?: string | null; familyName?: string | null } | null | undefined): string | null {
  const name = [fullName?.givenName?.trim(), fullName?.familyName?.trim()].filter(Boolean).join(' ')
  return storableName(name)
}

// The name Apple sends on a first sign-in is whatever the browser posted (web) or
// the app sent, so it is bounded before it is stored: at most APPLE_NAME_MAX
// characters (whole characters, never half an emoji), with what Postgres can't
// store (a NUL, a lone surrogate) taken out rather than failing the sign-in.
export const APPLE_NAME_MAX = 200
function storableName(name: string): string | null {
  const clean = Array.from(name.replaceAll('\u0000', '').toWellFormed()).slice(0, APPLE_NAME_MAX).join('').trim()
  return clean || null
}

// ---------------------------------------------------------------------------
// Apple server-to-server notifications (TN3194): a JWT Apple signs with the same
// keys as its id_tokens, POSTed to /api/apple/notifications. aud is the client the
// notification is about: the app's bundle ID or the web Services ID.
// ---------------------------------------------------------------------------

export type AppleNotificationType = 'consent-revoked' | 'account-delete' | 'email-disabled' | 'email-enabled'

export interface AppleNotification {
  type: AppleNotificationType
  sub: string
}

const APPLE_NOTIFICATION_TYPES: readonly string[] = ['consent-revoked', 'account-delete', 'email-disabled', 'email-enabled']

export function appleNotificationAudiences(): string[] {
  return [process.env.APPLE_BUNDLE_ID, process.env.APPLE_CLIENT_ID].filter((v): v is string => !!v)
}

// Returns the event, or null for a well-signed event of a type we don't handle.
// Throws on a bad signature, issuer, audience or expiry.
export async function verifyAppleNotification(jwt: string, jwks?: JSONWebKeySet): Promise<AppleNotification | null> {
  const audience = appleNotificationAudiences()
  if (!audience.length) throw new Error('apple notification: no client configured')
  const { payload } = await jwtVerify(jwt, keyResolver('apple', jwks), {
    algorithms: ['RS256'],
    issuer: [APPLE_ISSUER],
    audience,
  })
  // `events` arrives as a JSON string; accept an object too.
  let events: unknown = payload.events
  if (typeof events === 'string') {
    try {
      events = JSON.parse(events)
    } catch {
      throw new Error('apple notification: events is not JSON')
    }
  }
  const e = events as { type?: unknown; sub?: unknown } | null
  if (!e || typeof e.sub !== 'string' || !e.sub) throw new Error('apple notification: missing sub')
  if (typeof e.type !== 'string' || !APPLE_NOTIFICATION_TYPES.includes(e.type)) return null
  return { type: e.type as AppleNotificationType, sub: e.sub }
}

// Apple's two identity events (TN3194), and what each does here. Either way the
// YourParties account and its parties stay (they may still sign in by email).
//  - consent-revoked: the user stopped using their Apple ID with us, which they can
//    undo by signing in with Apple again. Sign them out but keep the link, so that
//    sign-in comes back to their own account (signInWithIdentity's known-identity
//    branch) rather than to a new one or an email-link refusal.
//  - account-delete: the Apple ID itself is gone, so the link goes too.
export async function applyAppleNotification(event: {
  type: 'consent-revoked' | 'account-delete'
  sub: string
}): Promise<boolean> {
  return event.type === 'account-delete' ? unlinkAppleIdentity(event.sub) : signOutAppleIdentity(event.sub)
}

async function findAppleIdentity(sub: string, caller: string): Promise<{ id: string; host_id: string } | null> {
  const { data, error } = await supabaseServer()
    .from('host_identities')
    .select('id, host_id')
    .eq('provider', 'apple')
    .eq('provider_account_id', sub)
    .maybeSingle()
  if (error) throw new Error(`${caller}: ` + error.message)
  return data as { id: string; host_id: string } | null
}

// Every session of the identity's account and any pending app sign-in code (which
// would mint a fresh session).
async function signOutHost(hostId: string, caller: string): Promise<void> {
  const sb = supabaseServer()
  for (const table of ['host_sessions', 'app_handoffs'] as const) {
    const { error } = await sb.from(table).delete().eq('host_id', hostId)
    if (error) throw new Error(`${caller} (${table}): ` + error.message)
  }
}

// consent-revoked: sign the account out everywhere, then forget the stored refresh
// token (Apple has already revoked it; the next Apple sign-in stores a fresh one
// through storeAppleRevokeToken). The identity row stays. Idempotent: an unknown
// sub matches nothing. Returns whether an identity was found.
export async function signOutAppleIdentity(sub: string): Promise<boolean> {
  const identity = await findAppleIdentity(sub, 'signOutAppleIdentity')
  if (!identity) return false
  await signOutHost(identity.host_id, 'signOutAppleIdentity')
  const { error } = await supabaseServer()
    .from('host_identities')
    .update({ revoke_token: null, revoke_client_id: null })
    .eq('id', identity.id)
  if (error) throw new Error('signOutAppleIdentity: ' + error.message)
  return true
}

// account-delete: sign the account out everywhere, then remove the identity row.
// Removed last, so a failure part-way leaves the identity to find on Apple's retry.
// Idempotent: an unknown sub matches nothing. Returns whether an identity was found.
export async function unlinkAppleIdentity(sub: string): Promise<boolean> {
  const identity = await findAppleIdentity(sub, 'unlinkAppleIdentity')
  if (!identity) return false
  await signOutHost(identity.host_id, 'unlinkAppleIdentity')
  const { error } = await supabaseServer().from('host_identities').delete().eq('id', identity.id)
  if (error) throw new Error('unlinkAppleIdentity: ' + error.message)
  return true
}

// Apple sends the user's name (and initial email choice) as a `user` form field
// on the FIRST authorization only, never inside the id_token, and never again.
// Parse defensively: the id_token stays authoritative for identity + email.
export function parseAppleUser(raw: string | null): { name: string | null } {
  if (!raw) return { name: null }
  try {
    const parsed = JSON.parse(raw) as { name?: { firstName?: unknown; lastName?: unknown } }
    const part = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
    const name = [part(parsed.name?.firstName), part(parsed.name?.lastName)].filter(Boolean).join(' ')
    return { name: storableName(name) }
  } catch {
    return { name: null }
  }
}

// ---------------------------------------------------------------------------
// The account-linking policy — the audited decision this feature hangs on.
// Mirrors consumeLoginToken's data shape: hosts are keyed by email and upserted
// with a last_login_at touch, so a social sign-in lands in exactly the account
// the emailed link would have used.
// ---------------------------------------------------------------------------

// Link a verified provider identity to a host account. Order:
//   1. a known identity is THE key — it can never be hijacked by a different
//      email at the provider (first link wins; the account email is not
//      rewritten afterwards);
//   2. otherwise a provider-verified email attaches to (or creates) the host
//      the magic-link flow would use for that address — attaching only when the
//      provider is the authority for it (mayJoinExisting), creating only when
//      mayCreate; otherwise EmailLinkRequiredError, and the person uses an
//      email link;
//   3. otherwise fail closed — no account is created from an unverified email.
export async function signInWithIdentity(
  identity: SocialIdentity,
  isRetry = false,
): Promise<SignedInHost> {
  const sb = supabaseServer()
  const now = new Date().toISOString()

  const { data: existing, error: lookupError } = await sb
    .from('host_identities')
    .select('host_id, hosts(id, email)')
    .eq('provider', identity.provider)
    .eq('provider_account_id', identity.providerAccountId)
    .maybeSingle()
  // Fail closed: a lookup error must not read as "no identity yet", or a
  // database blip would fall through to email linking and the wrong account.
  if (lookupError) throw new Error('signInWithIdentity: ' + lookupError.message)
  if (existing) {
    const { error: touchError } = await sb
      .from('hosts')
      .update({ last_login_at: now })
      .eq('id', existing.host_id as string)
    if (touchError) throw new Error('signInWithIdentity: ' + touchError.message)
    const host = existing.hosts as unknown as SignedInHost | null
    if (!host) throw new Error('signInWithIdentity: identity without a host')
    return { id: host.id, email: host.email }
  }

  if (!identity.email || !identity.emailVerified) {
    throw new Error('signInWithIdentity: no provider-verified email')
  }

  if (!identity.mayCreate) throw new EmailLinkRequiredError('not_authority')
  // A provider that isn't the authority for this address may (Apple) create its
  // account but never join one that exists: a plain insert, and a clash means an
  // account exists.
  const { data: host, error } = identity.mayJoinExisting
    ? await sb
        .from('hosts')
        .upsert({ email: identity.email, last_login_at: now }, { onConflict: 'email' })
        .select('id, email')
        .single()
    : await sb.from('hosts').insert({ email: identity.email, last_login_at: now }).select('id, email').single()
  if (error?.code === '23505' && !identity.mayJoinExisting) throw new EmailLinkRequiredError('existing')
  if (error || !host) throw new Error('signInWithIdentity: ' + (error?.message ?? 'no host'))

  const { error: linkError } = await sb.from('host_identities').insert({
    host_id: host.id as string,
    provider: identity.provider,
    provider_account_id: identity.providerAccountId,
    email: identity.email,
    name: identity.name,
  })
  if (linkError) {
    // Concurrent first sign-in won the unique race — reuse their row (the same
    // "exactly one wins" rule as consumeLoginToken's atomic used_at update).
    // One retry only: a 23505 implies the re-select finds the winner, but if it
    // ever doesn't (e.g. the row vanished under a concurrent deletion cascade),
    // fail loudly rather than recurse unboundedly.
    if (linkError.code === '23505' && !isRetry) return signInWithIdentity(identity, true)
    throw new Error('signInWithIdentity: ' + linkError.message)
  }
  return { id: host.id as string, email: host.email as string }
}
