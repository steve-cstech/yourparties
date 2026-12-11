import 'server-only'
import { cookies } from 'next/headers'
import { resolveSession, SESSION_TTL_MS, type SessionHost } from './host-auth'
import { SECURE } from './identity'
import { reportError } from './monitoring'

// httpOnly session cookie for signed-in hosts. The name lives here, next to the
// cookie code (host-auth is pure data logic); SESSION_TTL_MS stays in host-auth
// because the DB row's expires_at and this cookie's maxAge must match exactly.
export const SESSION_COOKIE = 'yp_session'

// The signed-in host for this request, or null. Safe in Server Components (read-only).
// A failed lookup (resolveSession throws) is reported and read as signed out for
// this render — the session cookie itself is untouched, so the next request
// after the blip is signed in again.
export async function getSignedInHost(): Promise<SessionHost | null> {
  try {
    return await resolveSession(await getSessionCookie())
  } catch (err) {
    reportError('session', 'resolving the session failed', { err, throttle: 'session:resolve' })
    return null
  }
}

export async function getSessionCookie(): Promise<string | null> {
  const c = await cookies()
  return c.get(SESSION_COOKIE)?.value ?? null
}

// The session cookie contract, in one place: both the Server Action path
// (setSessionCookie) and route-handler callbacks that set the cookie on a
// response (the OAuth callback) must use these exact attributes, or email-link
// and social sessions silently diverge.
export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: SECURE,
    sameSite: 'lax',
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  } as const
}

// Server Actions only (render can't set cookies).
export async function setSessionCookie(raw: string): Promise<void> {
  const c = await cookies()
  c.set(SESSION_COOKIE, raw, sessionCookieOptions())
}

export async function clearSessionCookie(): Promise<void> {
  const c = await cookies()
  c.delete(SESSION_COOKIE)
}
