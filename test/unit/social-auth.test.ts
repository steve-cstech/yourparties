import { describe, expect, it } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { createLocalJWKSet, exportJWK, importPKCS8, jwtVerify, SignJWT, type JSONWebKeySet } from 'jose'
import {
  APPLE_CLIENT_SECRET_TTL_SECONDS,
  appleAuthorizeUrl,
  appleClientSecret,
  appleConfig,
  appleEnabled,
  appleNativeEnabled,
  appleNativeName,
  APPLE_NAME_MAX,
  exchangeAppleCode,
  exchangedAppleSub,
  exchangeGoogleCode,
  revokeAppleToken,
  googleAuthorizeUrl,
  googleEnabled,
  parseAppleUser,
  safeNextPath,
  signState,
  verifyAppleIdToken,
  verifyAppleNativeIdToken,
  verifyAppleNotification,
  verifyGoogleIdToken,
  verifyState,
  type SocialOauthState,
} from '@/lib/social-auth'

// Test env for the config-derived pieces. Real .env.local values (if any) are
// deliberately overwritten so the unit assertions are hermetic.
const ecPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const ecPrivatePem = ecPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const rsaPair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const rsaPrivatePem = rsaPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()

process.env.SOCIAL_SIGNIN_DISABLED = ''
process.env.GOOGLE_CLIENT_ID = 'google-client-id'
process.env.GOOGLE_CLIENT_SECRET = 'google-client-secret'
process.env.GOOGLE_REDIRECT_URI = 'http://localhost:3000/auth/oauth/google/callback'
process.env.APPLE_TEAM_ID = 'TEAM123'
process.env.APPLE_KEY_ID = 'KEY123'
process.env.APPLE_CLIENT_ID = 'com.yourparties.web'
process.env.APPLE_REDIRECT_URI = 'https://yourparties.com/auth/oauth/apple/callback'
process.env.APPLE_PRIVATE_KEY = Buffer.from(ecPrivatePem, 'utf8').toString('base64')
process.env.APPLE_BUNDLE_ID = 'com.yourparties.app'

const TEST_KID = 'test-key-1'

// A JWKS matching rsaPair's PUBLIC key — passed as the override so the verify
// functions exercise their real code path against locally-signed tokens.
let testJwks: JSONWebKeySet | undefined
async function keys(): Promise<JSONWebKeySet> {
  if (!testJwks) {
    const jwk = await exportJWK(rsaPair.publicKey)
    testJwks = { keys: [{ ...jwk, kid: TEST_KID, alg: 'RS256', use: 'sig' }] }
  }
  return testJwks
}

async function signToken(
  claims: Record<string, unknown>,
  opts: { iss: string; aud: string; exp?: number },
): Promise<string> {
  const key = await importPKCS8(rsaPrivatePem, 'RS256')
  return await new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: TEST_KID })
    .setIssuer(opts.iss)
    .setAudience(opts.aud)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? Math.floor(Date.now() / 1000) + 120)
    .sign(key)
}

const capturingFetch = (
  captured: { url?: string; body?: string },
  status = 200,
  json: Record<string, unknown> = {},
): typeof fetch =>
  (async (url: RequestInfo | URL, init?: RequestInit) => {
    captured.url = String(url)
    captured.body = init?.body ? String(init.body) : ''
    return new Response(JSON.stringify(json), { status })
  }) as unknown as typeof fetch

describe('config gates (fail-inert like Spotify/Turnstile)', () => {
  it('treats each provider as independently inert, and honours the kill-switch', () => {
    expect(googleEnabled()).toBe(true)
    expect(appleEnabled()).toBe(true)

    const { GOOGLE_CLIENT_ID } = process.env
    process.env.GOOGLE_CLIENT_ID = ''
    expect(googleEnabled()).toBe(false)
    expect(appleEnabled()).toBe(true)
    process.env.GOOGLE_CLIENT_ID = GOOGLE_CLIENT_ID

    process.env.SOCIAL_SIGNIN_DISABLED = '1'
    expect(googleEnabled()).toBe(false)
    expect(appleEnabled()).toBe(false)
    process.env.SOCIAL_SIGNIN_DISABLED = ''
  })

  it('decodes the base64 .p8 and forgives a raw PEM', () => {
    expect(appleConfig().privateKey).toContain('-----BEGIN PRIVATE KEY-----')
    const base64 = process.env.APPLE_PRIVATE_KEY as string
    process.env.APPLE_PRIVATE_KEY = Buffer.from(base64, 'base64').toString('utf8')
    expect(appleConfig().privateKey).toContain('-----BEGIN PRIVATE KEY-----')
    process.env.APPLE_PRIVATE_KEY = base64
  })

  it('treats a malformed APPLE_PRIVATE_KEY as fail-inert and names the encoding problem', () => {
    const good = process.env.APPLE_PRIVATE_KEY as string
    // Present but not decodable → the button must not render (enabled=false),
    // and the config error must point at the encoding, not at dotenv.
    process.env.APPLE_PRIVATE_KEY = 'definitely-not-a-key'
    expect(appleEnabled()).toBe(false)
    expect(() => appleConfig()).toThrow(/neither a base64-encoded nor a raw PEM/)
    // Unset → the same fail-inert behavior, with the missing-env message.
    process.env.APPLE_PRIVATE_KEY = ''
    expect(appleEnabled()).toBe(false)
    expect(() => appleConfig()).toThrow(/Missing APPLE_PRIVATE_KEY/)
    process.env.APPLE_PRIVATE_KEY = good
    expect(appleEnabled()).toBe(true)
  })
})

describe('authorize URLs', () => {
  it('builds the google authorize URL with state, nonce and minimal scopes', () => {
    const url = new URL(googleAuthorizeUrl('csrf-1', 'nonce-1'))
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    const p = url.searchParams
    expect(p.get('client_id')).toBe('google-client-id')
    expect(p.get('redirect_uri')).toBe('http://localhost:3000/auth/oauth/google/callback')
    expect(p.get('response_type')).toBe('code')
    expect(p.get('scope')).toBe('openid email')
    expect(p.get('state')).toBe('csrf-1')
    expect(p.get('nonce')).toBe('nonce-1')
    expect(p.get('prompt')).toBe('select_account')
  })

  it('builds the apple authorize URL as a form_post, with the nonce', () => {
    const url = new URL(appleAuthorizeUrl('csrf-2', 'nonce-2'))
    expect(url.origin + url.pathname).toBe('https://appleid.apple.com/auth/authorize')
    const p = url.searchParams
    expect(p.get('client_id')).toBe('com.yourparties.web')
    expect(p.get('redirect_uri')).toBe('https://yourparties.com/auth/oauth/apple/callback')
    expect(p.get('response_type')).toBe('code')
    expect(p.get('scope')).toBe('name email')
    expect(p.get('response_mode')).toBe('form_post')
    expect(p.get('state')).toBe('csrf-2')
    expect(p.get('nonce')).toBe('nonce-2')
  })
})

describe('signState / verifyState', () => {
  const payload = (over: Partial<SocialOauthState> = {}): SocialOauthState => ({
    provider: 'google',
    csrf: 'csrf-1',
    nonce: 'nonce-1',
    next: '/parties',
    exp: Date.now() + 60_000,
    ...over,
  })

  it('round-trips a valid payload', () => {
    const p = payload()
    expect(verifyState(signState(p))).toEqual(p)
  })

  it('rejects a tampered signature', () => {
    const signed = signState(payload())
    const flipped = signed.endsWith('a') ? signed.slice(0, -1) + 'b' : signed.slice(0, -1) + 'a'
    expect(verifyState(flipped)).toBeNull()
  })

  it('rejects a tampered payload body', () => {
    const signed = signState(payload())
    const dot = signed.lastIndexOf('.')
    const body = JSON.parse(Buffer.from(signed.slice(0, dot), 'base64url').toString('utf8'))
    body.next = 'https://evil.example.com'
    const tampered =
      Buffer.from(JSON.stringify(body)).toString('base64url') + signed.slice(dot)
    expect(verifyState(tampered)).toBeNull()
  })

  it('rejects an expired payload', () => {
    const signed = signState(payload({ exp: Date.now() - 1 }))
    expect(verifyState(signed)).toBeNull()
  })

  it('rejects an unknown provider even with a valid signature', () => {
    // The signature is genuine — only the provider check can save us here.
    expect(verifyState(signState({ ...payload(), provider: 'facebook' as never }))).toBeNull()
  })

  it('rejects a garbage value', () => {
    expect(verifyState('')).toBeNull()
    expect(verifyState('no-dot-here')).toBeNull()
    expect(verifyState('.abc')).toBeNull()
  })

  it('round-trips payloads with special characters (split is on the last dot)', () => {
    const special = payload({ next: '/p/abc?s=1&x=%20' })
    expect(verifyState(signState(special))).toEqual(special)
  })
})

describe('safeNextPath (open-redirect guard)', () => {
  it('accepts relative paths and defaults to /parties', () => {
    expect(safeNextPath('/parties')).toBe('/parties')
    expect(safeNextPath('/p/abc/host?x=1')).toBe('/p/abc/host?x=1')
    expect(safeNextPath('/create?from=slug')).toBe('/create?from=slug')
    expect(safeNextPath(undefined)).toBe('/parties')
    expect(safeNextPath('')).toBe('/parties')
    expect(safeNextPath(' /parties ')).toBe('/parties') // trimmed, then safe
  })

  it('rejects anything that is not a same-origin relative path', () => {
    expect(safeNextPath('https://evil.example.com')).toBe('/parties')
    expect(safeNextPath('//evil.example.com')).toBe('/parties')
    expect(safeNextPath('javascript:alert(1)')).toBe('/parties')
    expect(safeNextPath('parties')).toBe('/parties')
    expect(safeNextPath('/a b')).toBe('/parties')
    expect(safeNextPath('/a\\b')).toBe('/parties')
    expect(safeNextPath('/' + 'a'.repeat(300))).toBe('/parties')
  })
})

async function verifyClientSecret(secret: string) {
  const jwk = await exportJWK(ecPair.publicKey)
  return jwtVerify(
    secret,
    createLocalJWKSet({ keys: [{ ...jwk, kid: 'KEY123', alg: 'ES256', use: 'sig' }] }),
    { algorithms: ['ES256'], issuer: 'TEAM123', audience: 'https://appleid.apple.com' },
  )
}

describe('appleClientSecret (the ES256 JWT Apple demands)', () => {
  it('mints a verifiable secret with the Apple-expected claims', async () => {
    const secret = await appleClientSecret('com.yourparties.web') // minted fresh → exp is in the future
    const { payload, protectedHeader } = await verifyClientSecret(secret)
    expect(protectedHeader.kid).toBe('KEY123')
    expect(payload.sub).toBe('com.yourparties.web')
    expect(payload.exp! - payload.iat!).toBe(APPLE_CLIENT_SECRET_TTL_SECONDS)
  })

  it('signs for the client it is given, not only the web Services ID', async () => {
    const { payload } = await verifyClientSecret(await appleClientSecret('com.yourparties.app'))
    expect(payload.sub).toBe('com.yourparties.app')
  })

  it('never approaches Apple\u2019s 6-month validity cap', () => {
    expect(APPLE_CLIENT_SECRET_TTL_SECONDS).toBeLessThan(180 * 24 * 60 * 60)
  })
})

describe('exchangeGoogleCode', () => {
  it('posts the code with the exact grant, client and redirect_uri', async () => {
    const captured: { url?: string; body?: string } = {}
    const token = await exchangeGoogleCode('code123', capturingFetch(captured, 200, { id_token: 'tok' }))
    expect(token).toBe('tok')
    expect(captured.url).toBe('https://oauth2.googleapis.com/token')
    const p = new URLSearchParams(captured.body ?? '')
    expect(p.get('code')).toBe('code123')
    expect(p.get('client_id')).toBe('google-client-id')
    expect(p.get('client_secret')).toBe('google-client-secret')
    expect(p.get('redirect_uri')).toBe('http://localhost:3000/auth/oauth/google/callback')
    expect(p.get('grant_type')).toBe('authorization_code')
  })

  it('throws on a non-200 and on a response without an id_token', async () => {
    const ok: { url?: string; body?: string } = {}
    await expect(exchangeGoogleCode('c', capturingFetch(ok, 400, {}))).rejects.toThrow()
    await expect(exchangeGoogleCode('c', capturingFetch(ok, 200, {}))).rejects.toThrow()
  })
})

describe('exchangeAppleCode', () => {
  it('posts with a freshly-minted client secret', async () => {
    const captured: { url?: string; body?: string } = {}
    const tokens = await exchangeAppleCode('code123', capturingFetch(captured, 200, { id_token: 'tok' }))
    expect(tokens).toEqual({ idToken: 'tok', refreshToken: null, clientId: 'com.yourparties.web' })
    expect(captured.url).toBe('https://appleid.apple.com/auth/token')
    const p = new URLSearchParams(captured.body ?? '')
    expect(p.get('grant_type')).toBe('authorization_code')
    expect(p.get('client_id')).toBe('com.yourparties.web')
    expect(p.get('client_secret')).toBeTruthy()
    expect(p.get('client_secret')).not.toBe('KEY123') // the secret is a JWT, not the key id
    expect((await verifyClientSecret(p.get('client_secret')!)).payload.sub).toBe('com.yourparties.web')
  })

  it('returns the refresh token, for revoking on account deletion', async () => {
    const tokens = await exchangeAppleCode(
      'code123',
      capturingFetch({}, 200, { id_token: 'tok', refresh_token: 'refresh-1' }),
    )
    expect(tokens.refreshToken).toBe('refresh-1')
  })

  it('throws on a non-200 and on a response without an id_token', async () => {
    const ok: { url?: string; body?: string } = {}
    await expect(exchangeAppleCode('c', capturingFetch(ok, 400, {}))).rejects.toThrow()
    await expect(exchangeAppleCode('c', capturingFetch(ok, 200, {}))).rejects.toThrow()
  })
})

describe('revokeAppleToken (TN3194)', () => {
  it('posts the token with a client secret signed for its own client id', async () => {
    const captured: { url?: string; body?: string } = {}
    await revokeAppleToken('refresh-1', 'com.yourparties.app', capturingFetch(captured, 200))
    expect(captured.url).toBe('https://appleid.apple.com/auth/revoke')
    const p = new URLSearchParams(captured.body ?? '')
    expect(p.get('client_id')).toBe('com.yourparties.app')
    expect(p.get('token')).toBe('refresh-1')
    expect(p.get('token_type_hint')).toBe('refresh_token')
    expect((await verifyClientSecret(p.get('client_secret')!)).payload.sub).toBe('com.yourparties.app')
  })

  it('throws on a non-200', async () => {
    await expect(revokeAppleToken('t', 'com.yourparties.web', capturingFetch({}, 400))).rejects.toThrow()
  })
})

describe('verifyGoogleIdToken', () => {
  const google = (claims: Record<string, unknown>, iss = 'https://accounts.google.com') =>
    signToken(claims, { iss, aud: 'google-client-id' })

  it('accepts a well-formed token and normalises the email', async () => {
    const token = await google({
      sub: 'g-123',
      email: 'Jane@Example.com',
      email_verified: true,
      nonce: 'n-1',
    })
    expect(await verifyGoogleIdToken(token, 'n-1', await keys())).toEqual({
      provider: 'google',
      providerAccountId: 'g-123',
      email: 'jane@example.com',
      emailVerified: true,
      mayJoinExisting: false,
      mayCreate: false,
      name: null,
    })
  })

  it('is the authority (may join or create an account) only for Gmail and its own Workspace domain', async () => {
    const may = async (claims: Record<string, unknown>) => {
      const id = await verifyGoogleIdToken(await google({ sub: 'g-9', email_verified: true, nonce: 'n-9', ...claims }), 'n-9', await keys())
      expect(id.mayCreate).toBe(id.mayJoinExisting)
      return id.mayJoinExisting
    }
    expect(await may({ email: 'Jane@Gmail.com' })).toBe(true)
    expect(await may({ email: 'jane@googlemail.com' })).toBe(true)
    expect(await may({ email: 'jane@acme.example', hd: 'acme.example' })).toBe(true)
    expect(await may({ email: 'jane@acme.example' })).toBe(false)
    expect(await may({ email: 'jane@acme.example', hd: 'other.example' })).toBe(false)
    expect(await may({ email: 'jane@gmail.com.evil.example' })).toBe(false)
  })

  it('accepts the non-https issuer form', async () => {
    const token = await google(
      { sub: 'g-2', email: 'a@example.com', email_verified: true, nonce: 'n-2' },
      'accounts.google.com',
    )
    expect((await verifyGoogleIdToken(token, 'n-2', await keys())).email).toBe('a@example.com')
  })

  it('rejects a nonce mismatch', async () => {
    const token = await google({ sub: 'g-3', email: 'a@example.com', email_verified: true, nonce: 'n-3' })
    await expect(verifyGoogleIdToken(token, 'something-else', await keys())).rejects.toThrow()
  })

  it('rejects a wrong issuer, a wrong audience and an expired token', async () => {
    const claims = { sub: 'g-4', email: 'a@example.com', email_verified: true, nonce: 'n-4' }
    const good = await google(claims)
    const wrongIss = await signToken(claims, { iss: 'https://evil.example.com', aud: 'google-client-id' })
    const wrongAud = await signToken(claims, {
      iss: 'https://accounts.google.com',
      aud: 'someone-elses-client',
    })
    const expired = await signToken(claims, {
      iss: 'https://accounts.google.com',
      aud: 'google-client-id',
      exp: Math.floor(Date.now() / 1000) - 10,
    })
    const jwks = await keys()
    await expect(verifyGoogleIdToken(good, 'n-4', jwks)).resolves.toBeTruthy()
    await expect(verifyGoogleIdToken(wrongIss, 'n-4', jwks)).rejects.toThrow()
    await expect(verifyGoogleIdToken(wrongAud, 'n-4', jwks)).rejects.toThrow()
    await expect(verifyGoogleIdToken(expired, 'n-4', jwks)).rejects.toThrow()
  })

  it('reports an unverified or missing email instead of trusting it', async () => {
    const unverified = await google({ sub: 'g-5', email: 'a@example.com', email_verified: false, nonce: 'n-5' })
    expect((await verifyGoogleIdToken(unverified, 'n-5', await keys())).emailVerified).toBe(false)
    const noEmail = await google({ sub: 'g-6', email_verified: true, nonce: 'n-6' })
    expect((await verifyGoogleIdToken(noEmail, 'n-6', await keys())).email).toBeNull()
  })

  it('rejects a token with no sub', async () => {
    const token = await google({ email: 'a@example.com', email_verified: true, nonce: 'n-7' })
    await expect(verifyGoogleIdToken(token, 'n-7', await keys())).rejects.toThrow()
  })
})

describe('verifyAppleIdToken', () => {
  const apple = (claims: Record<string, unknown>) =>
    signToken(claims, { iss: 'https://appleid.apple.com', aud: 'com.yourparties.web' })

  it('accepts a well-formed token, including Apple\u2019s string email_verified', async () => {
    const token = await apple({ sub: 'a-123', email: 'Ann@Example.com', email_verified: 'true', nonce: 'an-1' })
    expect(await verifyAppleIdToken(token, 'an-1', await keys())).toEqual({
      provider: 'apple',
      providerAccountId: 'a-123',
      email: 'ann@example.com',
      emailVerified: true,
      mayJoinExisting: false,
      mayCreate: true,
      name: null,
    })
  })

  it('may join an existing account only for an address Apple runs, and may always create one', async () => {
    const id = async (email: string) =>
      verifyAppleIdToken(await apple({ sub: 'a-9', email, email_verified: true, nonce: 'an-9' }), 'an-9', await keys())
    for (const email of ['ann@icloud.com', 'ann@me.com', 'ann@mac.com', 'x1y2@privaterelay.appleid.com']) {
      expect(await id(email)).toMatchObject({ mayJoinExisting: true, mayCreate: true })
    }
    for (const email of ['ann@gmail.com', 'ann@work.example', 'ann@icloud.com.evil.example']) {
      expect(await id(email)).toMatchObject({ mayJoinExisting: false, mayCreate: true })
    }
  })

  it('also accepts the boolean form', async () => {
    const token = await apple({ sub: 'a-2', email: 'a@example.com', email_verified: true, nonce: 'an-2' })
    expect((await verifyAppleIdToken(token, 'an-2', await keys())).emailVerified).toBe(true)
  })

  // Replay binding, as for Google: the nonce minted into the signed state must come
  // back inside the id_token, and a token with none is refused too.
  it('rejects a nonce mismatch and a missing nonce', async () => {
    const jwks = await keys()
    const mismatch = await apple({ sub: 'a-9', email: 'a@example.com', email_verified: 'true', nonce: 'an-9' })
    await expect(verifyAppleIdToken(mismatch, 'something-else', jwks)).rejects.toThrow(/nonce/)
    const missing = await apple({ sub: 'a-9', email: 'a@example.com', email_verified: 'true' })
    await expect(verifyAppleIdToken(missing, 'an-9', jwks)).rejects.toThrow(/nonce/)
  })

  it('rejects a wrong issuer, a wrong audience and an expired token', async () => {
    const jwks = await keys()
    const wrongIss = await signToken(
      { sub: 'a-3', email: 'a@example.com', email_verified: 'true' },
      { iss: 'https://evil.example.com', aud: 'com.yourparties.web' },
    )
    const wrongAud = await signToken(
      { sub: 'a-3', email: 'a@example.com', email_verified: 'true' },
      { iss: 'https://appleid.apple.com', aud: 'other-services-id' },
    )
    const expired = await signToken(
      { sub: 'a-3', email: 'a@example.com', email_verified: 'true' },
      { iss: 'https://appleid.apple.com', aud: 'com.yourparties.web', exp: Math.floor(Date.now() / 1000) - 10 },
    )
    await expect(verifyAppleIdToken(wrongIss, 'an-3', jwks)).rejects.toThrow()
    await expect(verifyAppleIdToken(wrongAud, 'an-3', jwks)).rejects.toThrow()
    await expect(verifyAppleIdToken(expired, 'an-3', jwks)).rejects.toThrow()
  })
})

describe('parseAppleUser (first sign-in only form field)', () => {
  it('joins the first and last name', () => {
    expect(parseAppleUser('{"name":{"firstName":"Ann","lastName":"Lee"}}')).toEqual({ name: 'Ann Lee' })
    expect(parseAppleUser('{"name":{"firstName":"Ann"}}')).toEqual({ name: 'Ann' })
  })

  it('is null for a missing, malformed or empty name', () => {
    expect(parseAppleUser(null)).toEqual({ name: null })
    expect(parseAppleUser('{"email":"a@example.com"}')).toEqual({ name: null })
    expect(parseAppleUser('not json')).toEqual({ name: null })
    expect(parseAppleUser('{"name":{"firstName":"  ","lastName":""}}')).toEqual({ name: null })
    expect(parseAppleUser('{"name":{"firstName":42,"lastName":["x"]}}')).toEqual({ name: null })
  })

  it('bounds what it stores: length, a NUL, a lone surrogate, never half an emoji', () => {
    const long = parseAppleUser(JSON.stringify({ name: { firstName: 'a'.repeat(100_000) } })).name!
    expect(long).toHaveLength(APPLE_NAME_MAX)
    const emoji = parseAppleUser(JSON.stringify({ name: { firstName: '\u{1F389}'.repeat(APPLE_NAME_MAX + 5) } })).name!
    expect(Array.from(emoji)).toHaveLength(APPLE_NAME_MAX)
    expect(emoji.isWellFormed()).toBe(true)
    expect(parseAppleUser('{"name":{"firstName":"An\\u0000n","lastName":"\\ud800Lee"}}')).toEqual({ name: 'Ann \uFFFDLee' })
    expect(appleNativeName({ givenName: 'b'.repeat(500) })).toHaveLength(APPLE_NAME_MAX)
  })
})

// ---------------------------------------------------------------------------
// The native app (Milestone 2): the app's challenge in the OAuth state, native
// Sign in with Apple pinned to the bundle ID, and Apple's server-to-server
// notifications.
// ---------------------------------------------------------------------------

const CHALLENGE = 'c'.repeat(43)

describe('the app challenge in the signed state', () => {
  const base: SocialOauthState = { provider: 'google', csrf: 'x', nonce: 'n', next: '/parties', exp: Date.now() + 60_000 }

  it('round-trips, and is absent for a web flow', () => {
    expect(verifyState(signState({ ...base, app: CHALLENGE }))?.app).toBe(CHALLENGE)
    expect(verifyState(signState(base))).not.toHaveProperty('app')
  })

  it('refuses a signed state whose challenge is not a 43-character base64url string', () => {
    expect(verifyState(signState({ ...base, app: 'short' }))).toBeNull()
    expect(verifyState(signState({ ...base, app: 'c'.repeat(42) + '!' }))).toBeNull()
  })
})

describe('appleNativeEnabled', () => {
  it('needs the bundle ID and the signing key, but not the web Services ID', () => {
    expect(appleNativeEnabled()).toBe(true)
    const { APPLE_CLIENT_ID, APPLE_BUNDLE_ID } = process.env
    process.env.APPLE_CLIENT_ID = ''
    expect(appleNativeEnabled()).toBe(true)
    process.env.APPLE_CLIENT_ID = APPLE_CLIENT_ID
    process.env.APPLE_BUNDLE_ID = ''
    expect(appleNativeEnabled()).toBe(false)
    process.env.APPLE_BUNDLE_ID = APPLE_BUNDLE_ID
    process.env.SOCIAL_SIGNIN_DISABLED = '1'
    expect(appleNativeEnabled()).toBe(false)
    process.env.SOCIAL_SIGNIN_DISABLED = ''
  })
})

describe('exchangeAppleCode for the native app', () => {
  it('uses the bundle ID as client, signs the secret for it, and sends no redirect_uri', async () => {
    const captured: { url?: string; body?: string } = {}
    const tokens = await exchangeAppleCode(
      'native-code',
      capturingFetch(captured, 200, { id_token: 'tok', refresh_token: 'r-1' }),
      { native: true },
    )
    expect(tokens).toEqual({ idToken: 'tok', refreshToken: 'r-1', clientId: 'com.yourparties.app' })
    const p = new URLSearchParams(captured.body ?? '')
    expect(p.get('client_id')).toBe('com.yourparties.app')
    expect(p.has('redirect_uri')).toBe(false)
    expect((await verifyClientSecret(p.get('client_secret')!)).payload.sub).toBe('com.yourparties.app')
  })
})

describe('verifyAppleNativeIdToken', () => {
  const NONCE = 'n'.repeat(43)
  const native = (claims: Record<string, unknown>, aud = 'com.yourparties.app') =>
    signToken(claims, { iss: 'https://appleid.apple.com', aud })

  it('accepts a bundle-ID token carrying the nonce as sent', async () => {
    const token = await native({ sub: 'a-native', email: 'A@Example.com', email_verified: 'true', nonce: NONCE })
    expect(await verifyAppleNativeIdToken(token, NONCE, await keys())).toEqual({
      provider: 'apple',
      providerAccountId: 'a-native',
      email: 'a@example.com',
      emailVerified: true,
      mayJoinExisting: false,
      mayCreate: true,
      name: null,
    })
  })

  it('refuses a Services-ID token, and the web verifier refuses a bundle-ID token', async () => {
    const jwks = await keys()
    const web = await native({ sub: 'a-1', nonce: NONCE }, 'com.yourparties.web')
    const app = await native({ sub: 'a-1', nonce: NONCE })
    await expect(verifyAppleNativeIdToken(web, NONCE, jwks)).rejects.toThrow()
    await expect(verifyAppleIdToken(app, 'n-1', jwks)).rejects.toThrow()
  })

  it('refuses a missing or different nonce, including its sha256', async () => {
    const jwks = await keys()
    const { createHash } = await import('node:crypto')
    const hashed = createHash('sha256').update(NONCE).digest('hex')
    await expect(verifyAppleNativeIdToken(await native({ sub: 'a-1' }), NONCE, jwks)).rejects.toThrow('nonce')
    await expect(verifyAppleNativeIdToken(await native({ sub: 'a-1', nonce: hashed }), NONCE, jwks)).rejects.toThrow('nonce')
  })
})

describe('exchangedAppleSub and appleNativeName', () => {
  it('reads the sub of a token from the exchange, and is null for garbage', async () => {
    expect(exchangedAppleSub(await signToken({ sub: 'a-9' }, { iss: 'https://appleid.apple.com', aud: 'x' }))).toBe('a-9')
    expect(exchangedAppleSub('not a jwt')).toBeNull()
  })

  it('joins the first sign-in name and is null without one', () => {
    expect(appleNativeName({ givenName: ' Ann ', familyName: 'Lee' })).toBe('Ann Lee')
    expect(appleNativeName({ givenName: null, familyName: null })).toBeNull()
    expect(appleNativeName(null)).toBeNull()
  })
})

describe('verifyAppleNotification (TN3194)', () => {
  const notification = (events: unknown, aud = 'com.yourparties.app') =>
    signToken({ events: typeof events === 'string' ? events : JSON.stringify(events) }, { iss: 'https://appleid.apple.com', aud })

  it('reads consent-revoked and account-delete for the app or the web client', async () => {
    const jwks = await keys()
    expect(await verifyAppleNotification(await notification({ type: 'consent-revoked', sub: 'a-1' }), jwks)).toEqual({
      type: 'consent-revoked',
      sub: 'a-1',
    })
    const web = await notification({ type: 'account-delete', sub: 'a-2' }, 'com.yourparties.web')
    expect(await verifyAppleNotification(web, jwks)).toEqual({ type: 'account-delete', sub: 'a-2' })
  })

  it('is null for a type it does not handle', async () => {
    expect(await verifyAppleNotification(await notification({ type: 'something-new', sub: 'a-1' }), await keys())).toBeNull()
  })

  it('refuses a wrong audience, a wrong issuer, a forged signature and a missing sub', async () => {
    const jwks = await keys()
    await expect(verifyAppleNotification(await notification({ type: 'consent-revoked', sub: 'a' }, 'someone-else'), jwks)).rejects.toThrow()
    const wrongIss = await signToken(
      { events: JSON.stringify({ type: 'consent-revoked', sub: 'a' }) },
      { iss: 'https://evil.example.com', aud: 'com.yourparties.app' },
    )
    await expect(verifyAppleNotification(wrongIss, jwks)).rejects.toThrow()
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const forged = await new SignJWT({ events: JSON.stringify({ type: 'consent-revoked', sub: 'a' }) })
      .setProtectedHeader({ alg: 'RS256', kid: TEST_KID })
      .setIssuer('https://appleid.apple.com')
      .setAudience('com.yourparties.app')
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + 60)
      .sign(other.privateKey)
    await expect(verifyAppleNotification(forged, jwks)).rejects.toThrow()
    await expect(verifyAppleNotification(await notification({ type: 'consent-revoked' }), jwks)).rejects.toThrow('sub')
  })
})
