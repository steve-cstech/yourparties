import { cookies } from 'next/headers'
import { isGuestToken } from './tokens'
import { guestNameInput } from './validation'

// Per-party guest token cookie (httpOnly). Minted in middleware on first GET of
// /p/[slug]; read here by Server Components and Server Actions.
export const guestCookieName = (slug: string) => `yp_g_${slug}`
// httpOnly host capability cookie, for return visits to the admin page.
export const hostCookieName = (partyId: string) => `yp_host_${partyId}`
// Non-httpOnly: prefills the display name. Authoritative name is stamped per row.
export const NAME_COOKIE = 'yp_name'

const ONE_YEAR = 60 * 60 * 24 * 365
// Secure only in production: localhost / LAN-IP dogfooding is plain http, where a
// Secure cookie would be silently dropped. Exported so every cookie-setting module
// (here, host-session, the Spotify OAuth callback) shares one definition.
export const SECURE = process.env.NODE_ENV === 'production'

// Only a value of the shape newGuestToken mints counts as an identity. A cookie
// someone else chose (a doctored link can plant one) is treated as no cookie, so the
// guest is given a fresh token of our own instead of sharing the planted one.
export async function getGuestToken(slug: string): Promise<string | null> {
  const c = await cookies()
  const value = c.get(guestCookieName(slug))?.value
  return isGuestToken(value) ? value : null
}

// The name cookie isn't httpOnly (the page prefills from it) and the guest can set it
// to anything, so it is held to the same rule as a typed name — 60 characters, the
// guest-text filter, storable — before it becomes a photo caption or a push line.
// A value that fails reads as no name.
export async function getGuestName(): Promise<string | null> {
  const c = await cookies()
  const parsed = guestNameInput.safeParse(c.get(NAME_COOKIE)?.value)
  return parsed.success ? parsed.data : null
}

export async function setGuestName(name: string): Promise<void> {
  const c = await cookies()
  c.set(NAME_COOKIE, name, {
    httpOnly: false,
    secure: SECURE,
    sameSite: 'lax',
    path: '/',
    maxAge: ONE_YEAR,
  })
}

export async function getHostCookie(partyId: string): Promise<string | null> {
  const c = await cookies()
  return c.get(hostCookieName(partyId))?.value ?? null
}

// The host cookie's options, shared by the action that drops it (setHostCookie) and
// the guest-page preview route, which sets it on its redirect response.
export const hostCookieOptions = () =>
  ({ httpOnly: true, secure: SECURE, sameSite: 'lax', path: '/', maxAge: ONE_YEAR }) as const

export async function setHostCookie(partyId: string, token: string): Promise<void> {
  const c = await cookies()
  c.set(hostCookieName(partyId), token, hostCookieOptions())
}
