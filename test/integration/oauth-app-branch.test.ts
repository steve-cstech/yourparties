import { describe, it, expect, beforeAll, vi } from 'vitest'
import { NextRequest } from 'next/server'

// The OAuth callback's app branch (Milestone 2): a flow the native app started
// (?app=<challenge>) must hand a device-bound code to /auth/app-complete (a verified
// app link, never the custom scheme) and
// never set the web session, while a web flow is unchanged. Runs the real start and
// callback routes against the real local Supabase; only the two calls to Google (the
// code exchange and the id_token check) are replaced, because they reach the network.
const h = vi.hoisted(() => {
  process.env.SOCIAL_SIGNIN_DISABLED = ''
  process.env.GOOGLE_CLIENT_ID = 'google-client-id'
  process.env.GOOGLE_CLIENT_SECRET = 'google-client-secret'
  process.env.GOOGLE_REDIRECT_URI = 'http://localhost:3000/auth/oauth/google/callback'
  return { email: '', fail: false }
})

vi.mock('@/lib/social-auth', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/social-auth')>()
  return {
    ...real,
    exchangeGoogleCode: async () => 'id-token',
    verifyGoogleIdToken: async () => {
      if (h.fail) throw new Error('google id_token: nonce mismatch')
      return { provider: 'google' as const, providerAccountId: 'g-' + h.email, email: h.email, emailVerified: true, mayJoinExisting: true, mayCreate: true, name: null }
    },
  }
})

import { GET as start } from '@/app/auth/oauth/[provider]/start/route'
import { GET as callback } from '@/app/auth/oauth/[provider]/callback/route'
import { consumeSessionHandoff } from '@/lib/app-auth'
import { challengeFor } from '@/lib/host-auth'
import { OAUTH_STATE_COOKIE } from '@/lib/social-auth'
import { newAuthToken } from '@/lib/tokens'

// The site URL comes from .env.local (127.0.0.1 locally), so compare paths.
const pathOf = (url: string) => new URL(url).pathname
const pathAndQuery = (url: string) => new URL(url).pathname + new URL(url).search

const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const google = { params: Promise.resolve({ provider: 'google' }) }

// Start a flow, then come back to the callback with the cookie and state it minted.
async function roundTrip(startQuery: string, callbackQuery: (state: string) => string) {
  const started = await start(new NextRequest(`http://localhost:3000/auth/oauth/google/start${startQuery}`), google)
  const cookie = started.cookies.get(OAUTH_STATE_COOKIE)?.value
  const state = new URL(started.headers.get('location') ?? '').searchParams.get('state')
  if (!cookie || !state) throw new Error('start did not mint a state')
  const back = await callback(
    new NextRequest(`http://localhost:3000/auth/oauth/google/callback?${callbackQuery(state)}`, {
      headers: { cookie: `${OAUTH_STATE_COOKIE}=${cookie}` },
    }),
    google,
  )
  return { location: back.headers.get('location') ?? '', session: back.cookies.get('yp_session')?.value }
}

dbDescribe('OAuth callback: the app branch', () => {
  beforeAll(() => {
    h.fail = false
  })

  it('hands the app a code bound to its challenge, and sets no web session', async () => {
    h.email = `oauth${Math.random().toString(36).slice(2, 10)}@example.com`
    const verifier = newAuthToken()
    const { location, session } = await roundTrip(`?app=${challengeFor(verifier)}`, (s) => `code=c&state=${s}`)
    expect(pathOf(location)).toBe('/auth/app-complete')
    expect(location).not.toContain('yourparties://')
    expect(session).toBeUndefined()

    const code = new URL(location).searchParams.get('code') ?? ''
    expect(await consumeSessionHandoff(code, newAuthToken())).toBeNull() // another device
    expect((await consumeSessionHandoff(code, verifier))?.email).toBe(h.email)
  })

  it('sends the app its errors once the state is trusted', async () => {
    const challenge = challengeFor(newAuthToken())
    expect(pathAndQuery((await roundTrip(`?app=${challenge}`, (s) => `state=${s}`)).location)).toBe('/auth/app-complete?error=denied')
    h.fail = true
    try {
      expect(pathAndQuery((await roundTrip(`?app=${challenge}`, (s) => `code=c&state=${s}`)).location)).toBe(
        '/auth/app-complete?error=oauth',
      )
    } finally {
      h.fail = false
    }
  })

  it('sends a forged state to the web /signin, since nothing says it was the app', async () => {
    const { location } = await roundTrip(`?app=${challengeFor(newAuthToken())}`, () => 'code=c&state=forged')
    expect(pathAndQuery(location)).toBe('/signin?error=oauth')
  })

  it('refuses a malformed challenge at the start, back to the app', async () => {
    const res = await start(new NextRequest('http://localhost:3000/auth/oauth/google/start?app=short'), google)
    expect(pathAndQuery(res.headers.get('location') ?? '')).toBe('/auth/app-complete?error=oauth')
  })

  it('leaves the web flow as it was: a yp_session cookie and a same-site redirect', async () => {
    h.email = `oauth${Math.random().toString(36).slice(2, 10)}@example.com`
    const { location, session } = await roundTrip('', (s) => `code=c&state=${s}`)
    expect(location.startsWith('http')).toBe(true)
    expect(new URL(location).pathname).toBe('/parties')
    expect(session).toBeTruthy()
  })
})
