import * as Crypto from 'expo-crypto'

// The device binding for every sign-in (PKCE-style, see supabase/migrations/0029):
// a random verifier stays on this phone, and only its challenge is sent. The
// server's challengeFor (src/lib/host-auth.ts) must compute the same string:
// base64url(sha256(verifier)), no padding.

export function base64url(base64: string): string {
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

// 32 random bytes as 43 base64url characters, the shape the server expects.
export function newVerifier(): string {
  const bytes = Crypto.getRandomBytes(32)
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63]
    if (i + 1 < bytes.length) out += ALPHABET[(n >> 6) & 63]
    if (i + 2 < bytes.length) out += ALPHABET[n & 63]
  }
  return out
}

export async function challengeFor(verifier: string): Promise<string> {
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
    encoding: Crypto.CryptoEncoding.BASE64,
  })
  return base64url(digest)
}
