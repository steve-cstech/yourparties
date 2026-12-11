import * as Sentry from '@sentry/nextjs'
import { SENTRY_PRIVACY_OPTIONS } from '@/lib/sentry-scrub'
import { captureRequestErrorThrottled } from '@/lib/monitoring'

// Server-side error monitoring (Sentry). The DSN lives only in the server
// environment — encrypted on Vercel, unset locally — so a missing DSN makes
// Sentry.init a no-op: local dev and `npm test` never touch the network, and
// monitoring can never break a user action (the logEvent rule).
//
// Server-only on purpose: the browser SDK would add ~25 KB to the guest route,
// over the parent spec's 120 KB guest JavaScript budget. Client-side capture can
// be revisited when a lighter option exists.
export async function register() {
  const dsn = process.env.SENTRY_DSN
  if (!dsn) return

  Sentry.init({
    dsn,
    environment: process.env.VERCEL_ENV ?? 'development',
    // Errors only, no tracing: the funnel events own the product numbers, and
    // traces would spend the free-tier quota on traffic that isn't a bug.
    tracesSampleRate: 0,
    // The SDK collects cookies, headers, IPs, query strings and local variables by
    // default, and here those carry host links and guest identities. Everything is
    // switched off explicitly, and beforeSend strips and redacts what is left (the
    // request URL is always attached). See src/lib/sentry-scrub.ts; a unit test pins
    // both, so an SDK upgrade can't quietly turn collection back on.
    ...SENTRY_PRIVACY_OPTIONS,
  })
}

// Uncaught errors in Server Components, Server Actions and route handlers. Without
// this hook Next swallows them into its own logs and Sentry never hears of them.
// Throttled per route (see monitoring.ts), so a script throwing on purpose can't
// spend the quota. A no-op when register() skipped init (no DSN).
export const onRequestError = captureRequestErrorThrottled
