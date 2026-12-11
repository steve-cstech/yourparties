'use client'

import { useEffect } from 'react'

// Registers public/sw.js (offline fallback only — see that file for why it is not a
// caching layer). Production only: in `next dev` a service worker intercepts
// navigations across HMR reloads and makes debugging confusing, and there is nothing
// offline to test locally.
//
// process.env.NODE_ENV is inlined at build time, so this branch is dead code in the
// production bundle and never registers in dev.
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return
    if (!('serviceWorker' in navigator)) return
    // Failure is non-fatal: the app works fine without a service worker.
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  }, [])
  return null
}
