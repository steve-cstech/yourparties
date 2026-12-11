import 'server-only'
import { supabaseServer } from './supabase-server'
import { challengeFor, hashToken, type SignedInHost } from './host-auth'
import { newAuthToken } from './tokens'
import { reportError } from './monitoring'

// Single-use codes that hand a sign-in result back to the native app (0029). Pure
// data logic (no cookies, no request), like host-auth.ts, so it runs against the
// real database in the integration tests. The routes are under
// src/app/api/app/v1/auth/ and the OAuth callback's app branch.
//
//   'session'     — minted by the OAuth callback for the challenge the app sent to
//                   /auth/oauth/<provider>/start?app=…; redeemed once at
//                   /api/app/v1/auth/exchange together with the verifier.
//   'apple_nonce' — minted by /api/app/v1/auth/apple/nonce; consumed once by
//                   /api/app/v1/auth/apple, which checks it against the token's
//                   nonce claim. Never redeemable for a session.

export type HandoffKind = 'session' | 'apple_nonce'

// Where the OAuth callback sends the app's result: an https path claimed by the app
// as a verified universal link / App Link (AASA_COMPONENTS in app-links.ts), which the
// auth session in the app (WebBrowser.openAuthSessionAsync) is waiting for. Never the
// yourparties:// scheme: any app can register a custom scheme, so a sign-in someone
// else started with their own challenge would hand its code to their app. Opened
// anywhere else (a phished browser), it lands on our own terminal page, which shows
// nothing.
export const APP_AUTH_COMPLETE_PATH = '/auth/app-complete'

export function appAuthCompleteUrl(params: { code: string } | { error: string }): string {
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
  return `${site}${APP_AUTH_COMPLETE_PATH}?${new URLSearchParams(params).toString()}`
}

// A session code only has to survive the hop from the sign-in sheet back into the app.
export const SESSION_HANDOFF_TTL_MS = 5 * 60 * 1000
// A nonce has to outlive the Apple sheet, where the user may pause.
export const APPLE_NONCE_TTL_MS = 10 * 60 * 1000

// Expired rows are swept on each mint, a bounded batch at a time, once they are a
// day past expiry (kept that long so a late redeem fails as "expired", not "unknown").
const SWEEP_AFTER_MS = 24 * 60 * 60 * 1000
const SWEEP_BATCH = 100

// Every app secret on the wire — verifiers, challenges, handoff codes, nonces,
// emailed tokens, sessions, host links — is 32 random bytes in base64url (43
// characters; newAuthToken / newHostToken). Anything else is refused before it
// reaches the database.
export const APP_SECRET_RE = /^[A-Za-z0-9_-]{43}$/

export function isAppSecret(value: unknown): value is string {
  return typeof value === 'string' && APP_SECRET_RE.test(value)
}

async function sweepExpired(): Promise<void> {
  const sb = supabaseServer()
  const cutoff = new Date(Date.now() - SWEEP_AFTER_MS).toISOString()
  const { data, error } = await sb.from('app_handoffs').select('id').lt('expires_at', cutoff).limit(SWEEP_BATCH)
  const ids = (data ?? []).map((row) => row.id as string)
  const deleted = !error && ids.length ? await sb.from('app_handoffs').delete().in('id', ids) : null
  const failure = error ?? deleted?.error
  if (failure) reportError('app-auth', 'sweeping expired handoffs failed', { err: failure, throttle: 'app-handoff-sweep' })
}

// Mint a handoff code. A session code needs both the account and the device's
// challenge; a nonce has neither (the 0029 CHECK enforces the shapes).
export async function mintHandoff(
  kind: 'session',
  binding: { challenge: string; hostId: string },
): Promise<string>
export async function mintHandoff(kind: 'apple_nonce'): Promise<string>
export async function mintHandoff(
  kind: HandoffKind,
  binding?: { challenge: string; hostId: string },
): Promise<string> {
  const raw = newAuthToken()
  const ttl = kind === 'session' ? SESSION_HANDOFF_TTL_MS : APPLE_NONCE_TTL_MS
  const { error } = await supabaseServer()
    .from('app_handoffs')
    .insert({
      code_hash: hashToken(raw),
      kind,
      challenge: binding?.challenge ?? null,
      host_id: binding?.hostId ?? null,
      expires_at: new Date(Date.now() + ttl).toISOString(),
    })
  if (error) throw new Error('mintHandoff: ' + error.message)
  // Best effort: a failed sweep is logged and never blocks the sign-in.
  try {
    await sweepExpired()
  } catch (err) {
    reportError('app-auth', 'sweeping expired handoffs failed', { err, throttle: 'app-handoff-sweep' })
  }
  return raw
}

// Redeem a session code with the device's verifier. Atomic, like consumeLoginToken:
// the kind, the challenge, used_at and expiry are all in the one UPDATE's WHERE, so
// two concurrent redeems can't both win, a nonce can never be redeemed here, and a
// wrong verifier doesn't burn the code. Returns the account, or null.
export async function consumeSessionHandoff(code: string, verifier: string): Promise<SignedInHost | null> {
  if (!isAppSecret(code) || !isAppSecret(verifier)) return null
  const now = new Date().toISOString()
  const { data } = await supabaseServer()
    .from('app_handoffs')
    .update({ used_at: now })
    .eq('code_hash', hashToken(code))
    .eq('kind', 'session')
    .eq('challenge', challengeFor(verifier))
    .is('used_at', null)
    .gt('expires_at', now)
    .select('hosts(id, email)')
    .maybeSingle()
  const host = data?.hosts as unknown as SignedInHost | null | undefined
  return host ? { id: host.id, email: host.email } : null
}

// Use up an Apple nonce. True only the first time, and only before it expires.
export async function consumeAppleNonce(nonce: string): Promise<boolean> {
  if (!isAppSecret(nonce)) return false
  const now = new Date().toISOString()
  const { data } = await supabaseServer()
    .from('app_handoffs')
    .update({ used_at: now })
    .eq('code_hash', hashToken(nonce))
    .eq('kind', 'apple_nonce')
    .is('used_at', null)
    .gt('expires_at', now)
    .select('id')
    .maybeSingle()
  return !!data
}
