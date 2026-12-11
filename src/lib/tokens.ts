// Token minting. Uses Web Crypto (crypto.getRandomValues), which exists in both
// the Node and Edge runtimes, so these helpers are runtime-agnostic.

// Lowercase RFC4648 base32 alphabet (a-z, 2-7). URL-safe, case-insensitive-friendly.
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n)
  crypto.getRandomValues(b)
  return b
}

// The shape of a guest slug, as minted below (and as older, hand-picked demo slugs
// were). Here rather than in validation.ts so middleware can use it without zod.
export const SLUG_PATTERN = /^[A-Za-z0-9_-]{1,40}$/

// The shape newGuestToken mints. A cookie that doesn't match was not made by us:
// it is never treated as a guest identity (identity.ts, middleware).
export const GUEST_TOKEN_PATTERN = /^[0-9a-f]{32}$/
export const isGuestToken = (v: unknown): v is string => typeof v === 'string' && GUEST_TOKEN_PATTERN.test(v)

// Public capability in the shareable URL. ~10 base32 chars ≈ 50 bits: unguessable
// but not secret, and within SLUG_PATTERN (above).
export function newGuestSlug(len = 10): string {
  const bytes = randomBytes(len)
  let out = ''
  for (let i = 0; i < len; i++) out += BASE32[bytes[i] & 31]
  return out
}

// Secret admin capability: 32 random bytes, base64url.
export function newHostToken(): string {
  return base64url(randomBytes(32))
}

// Per-party guest identity token: 16 random bytes -> 32 hex chars (128 bits).
// Minted in middleware on first GET of /p/[slug]. Lives here so all token
// generation is in one audited place (and runs in both Edge and Node).
export function newGuestToken(): string {
  const bytes = randomBytes(16)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

// CSRF nonce for the Spotify OAuth round-trip: 16 random bytes -> 32 hex chars
// (128 bits). Sent as the `state` param and bound into the signed oauth cookie;
// the callback requires query.state === cookie.nonce. Same shape/entropy as the
// guest token — minted here to keep all token generation in one audited place.
export function newOauthNonce(): string {
  const bytes = randomBytes(16)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

// Host sign-in link and session secrets: 32 random bytes, base64url (256 bits).
// Only their SHA-256 hash is stored (see src/lib/host-auth.ts).
export function newAuthToken(): string {
  return base64url(randomBytes(32))
}

function base64url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
