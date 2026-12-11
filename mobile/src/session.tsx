import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AppOwnedParty, AppSessionResult } from '../../src/lib/app-api-types'
import { syncDevice } from './push'
import { api, ApiError } from './api'
import { addPendingSignOut, clearSession, getPendingSignOuts, getSession, removePendingSignOut, setSession } from './secure'

// The signed-in account, if any. Signing in is optional: hosting works from a held
// host link alone. The session token itself stays in secure storage and is read
// from there for each call; only the email is kept in memory.

type State =
  | { status: 'loading' }
  | { status: 'signedOut' }
  // parties is null when /me couldn't be reached (offline, 5xx): the account's
  // parties are unknown, which is not the same as having none.
  | { status: 'signedIn'; email: string | null; parties: AppOwnedParty[] | null }

interface SessionContextValue {
  state: State
  signedIn: (result: AppSessionResult) => Promise<void>
  signOut: () => Promise<void>
  // The server refused this session: forget it locally, no network call. Only if it
  // is still the stored one, so a late refusal of an old session can't sign out a
  // newer sign-in. The api calls it on every session_expired (wired below); screens
  // call it only after deleting the account.
  expire: (failedSession: string) => Promise<void>
  // Re-runs /me: a 401 signs out locally, anything else (offline, 5xx) keeps the session.
  refresh: () => Promise<void>
}

const SessionContext = createContext<SessionContextValue | null>(null)

// Sessions signed out with no signal are still live on the server: end each one now.
// Done (or already gone, a 401) forgets it; anything else keeps it for next time.
async function retryPendingSignOuts(): Promise<void> {
  try {
    for (const session of await getPendingSignOuts()) {
      try {
        await api.signOut(session)
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 401)) continue
      }
      await removePendingSignOut(session)
    }
  } catch {
    // Tried again on the next refresh.
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' })

  // Bumped by every change of who is signed in, so a /me answer that lands after
  // a sign-out, expiry or newer refresh is dropped instead of undoing it.
  const generation = useRef(0)

  const expire = useCallback(async (failedSession: string) => {
    if ((await getSession()) !== failedSession) return
    generation.current++
    await clearSession()
    setState({ status: 'signedOut' })
  }, [])

  // Declared before the /me effect, so the hook is in place for its first call.
  useEffect(() => api.onSessionExpired(expire), [expire])

  const refresh = useCallback(async () => {
    const mine = ++generation.current
    void retryPendingSignOuts()
    let session: string | null = null
    try {
      session = await getSession()
      if (mine !== generation.current) return
      if (!session) return setState({ status: 'signedOut' })
      const me = await api.me(session)
      if (mine !== generation.current) return
      setState({ status: 'signedIn', email: me.email, parties: me.parties })
      // The server ties this phone's notifications to the session, so a new sign-in
      // registers again (silently: permission is only asked for from the switch).
      void syncDevice(session)
    } catch (err) {
      if (mine !== generation.current) return
      // A 401 means the session is gone (signed out elsewhere, expired, or the
      // Apple ID cut us off); session_expired was already expired by the api hook,
      // this covers any other 401. Anything else, e.g. offline, keeps it.
      if (session && err instanceof ApiError && err.status === 401) {
        await expire(session)
      } else if (!session) {
        // The stored session couldn't even be read: nothing says who is signed in, so
        // a start-up read shows the signed-out screens (nothing is cleared on the
        // phone) rather than waiting forever; a later refresh tries again.
        setState((prev) => (prev.status === 'loading' ? { status: 'signedOut' } : prev))
      } else {
        // Offline or a server error keeps the session; the parties are unknown, unless
        // a list is already shown.
        setState((prev) =>
          prev.status === 'signedIn' ? prev : { status: 'signedIn', email: null, parties: null },
        )
      }
    }
  }, [expire])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const signedIn = useCallback(
    async (result: AppSessionResult) => {
      generation.current++
      await setSession(result.session)
      setState({ status: 'signedIn', email: result.email, parties: [] })
      await refresh()
    },
    [refresh],
  )

  const signOut = useCallback(async () => {
    generation.current++
    const session = await getSession()
    await clearSession()
    setState({ status: 'signedOut' })
    // The device has already forgotten the session either way. If the server didn't
    // hear (offline, 5xx), it is kept aside and ended on a later refresh; a 401 means
    // the server has no such session.
    if (session)
      await api.signOut(session).catch(async (err) => {
        if (!(err instanceof ApiError && err.status === 401)) await addPendingSignOut(session).catch(() => {})
      })
  }, [])

  const value = useMemo(() => ({ state, signedIn, signOut, expire, refresh }), [state, signedIn, signOut, expire, refresh])
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext)
  if (!value) throw new Error('useSession outside SessionProvider')
  return value
}
