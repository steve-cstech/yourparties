// Where the app's API lives. EXPO_PUBLIC_* is inlined into the bundle, so this may
// only ever hold public values: a development build points it at a local server.
// Production links must use the www host (the bare domain redirects, and a redirect
// drops the Authorization header).
export const SITE_URL = (process.env.EXPO_PUBLIC_SITE_URL ?? 'https://www.yourparties.com').replace(/\/$/, '')

// The auth session waits for this URL; the OAuth callback redirects to it. It is an
// https path the app claims as a verified universal link / App Link, never the
// yourparties:// scheme, which any app could register and so catch the code.
export const AUTH_COMPLETE_URL = `${SITE_URL}/auth/app-complete`
