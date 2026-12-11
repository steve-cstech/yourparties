// Minimal service worker: an offline fallback, nothing more.
//
// Deliberately NOT a caching layer for the app. Guest pages are cookie- and
// data-dependent (your claims, your RSVP), and a stale cached copy of someone else's
// party state would be worse than an honest "you're offline" page. So this worker:
//   - precaches exactly one page (/offline) at install time,
//   - serves that page for a failed NAVIGATION request,
//   - never intercepts anything else (API calls, assets, actions pass straight
//     through to the network, uncached).
//
// Bump CACHE_NAME to ship a new offline page; old caches are dropped on activate.
const CACHE_NAME = 'yp-offline-v2'
const OFFLINE_URL = '/offline'

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.add(new Request(OFFLINE_URL, { cache: 'reload' }))),
  )
  // Take over as soon as the new worker is installed (nothing is cached but the
  // fallback page, so there is no stale-content risk in activating early).
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n)))
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  // Only same-origin GET navigations are eligible. Everything else (POSTs to server
  // actions, /api calls, cross-origin fonts/images) goes to the network untouched.
  if (request.method !== 'GET' || request.mode !== 'navigate') return
  if (new URL(request.url).origin !== self.location.origin) return

  event.respondWith(
    fetch(request).catch(async () => {
      const cached = await caches.match(OFFLINE_URL)
      return cached ?? new Response('You are offline.', { status: 503, headers: { 'content-type': 'text/plain' } })
    }),
  )
})
