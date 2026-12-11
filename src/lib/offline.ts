// Client-safe (no imports): what a Server Action call becomes when it never
// reaches the server. Such a call throws in the browser (no connection, a dropped
// request), and a throw left unhandled inside a transition replaces the page with
// "This page couldn't load", losing whatever the guest typed. orOffline turns it
// into the ordinary error result, so the form shows this sentence instead.
// test/unit/guest-actions-offline.test.ts fails on a guest action call without it.

export const OFFLINE = 'That didn’t go through. Check your connection and try again.'

export function orOffline<T>(call: Promise<T>): Promise<T | { ok: false; error: string }> {
  return call.catch(() => ({ ok: false as const, error: OFFLINE }))
}
