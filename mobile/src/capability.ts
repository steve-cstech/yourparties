import { isSessionExpired, type Capability } from './api'
import { getHostLink, getSession } from './secure'

// The server's rule is "a link decides alone, a session covers owned parties only".
// The bearer still rides along with a held link, because loadHostView and the
// "Remind me next year" op read it to know who is signed in. The cost: a bad
// bearer is a 401 even next to a valid link, so withCapability drops the session
// and retries once with the link alone.

// No slug (a brand-new party): the session alone.
export async function capabilityFor(slug?: string | null): Promise<Capability> {
  const [held, session] = await Promise.all([slug ? getHostLink(slug) : null, getSession()])
  const cap: Capability = {}
  if (held) cap.hostToken = held.hostToken
  if (session) cap.session = session
  return cap
}

// On session_expired the api has already signed out the session this call sent
// (createApi's onSessionExpired hook, so a newer sign-in that landed meanwhile is
// left alone); this retries once with the held link, or rethrows when there is none.
export async function withCapability<T>(
  slug: string | null | undefined,
  call: (cap: Capability) => Promise<T>,
): Promise<T> {
  const cap = await capabilityFor(slug)
  try {
    return await call(cap)
  } catch (err) {
    if (isSessionExpired(err) && cap.session && cap.hostToken) return call({ hostToken: cap.hostToken })
    throw err
  }
}
