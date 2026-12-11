// v11 moved withSentryConfig to the /config subpath export.
import { withSentryConfig } from '@sentry/nextjs/config'

// Production must have a durable (Redis) limiter and an unsubscribe-link key. Every email-sending limit fails
// closed without one, and the in-memory fallback resets per serverless instance, so
// a production deploy without Redis would be either broken or uncapped. Fail the
// BUILD instead of finding out from Resend. "Production" is VERCEL_ENV=production
// (the same definition as isProd() in src/lib/rate-limit.ts); preview builds and
// local dev are not blocked. Mirrors redisEnv(): either name pair, empty = unset.
if (process.env.VERCEL_ENV === 'production') {
  const env = process.env
  const redis =
    (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) ||
    (env.KV_REST_API_URL && env.KV_REST_API_TOKEN)
  if (!redis) {
    throw new Error(
      'Production build refused: Redis is not configured. Set UPSTASH_REDIS_REST_URL + ' +
        'UPSTASH_REDIS_REST_TOKEN (or connect the Vercel Marketplace Redis integration, ' +
        'which sets KV_REST_API_URL + KV_REST_API_TOKEN). See .env.example.',
    )
  }
  // The HMAC key for guest-email unsubscribe links. Required rather than falling
  // back to SUPABASE_SECRET_KEY: rotating that key would silently break every
  // unsubscribe link already sent (see src/lib/guest-mail.ts).
  if (!env.EMAIL_LINK_SECRET) {
    throw new Error(
      'Production build refused: EMAIL_LINK_SECRET is not set. It signs the unsubscribe ' +
        'link in every guest email. Generate one with `openssl rand -base64 32`. See .env.example.',
    )
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Dev only. .env.local points NEXT_PUBLIC_SITE_URL at 127.0.0.1, so every link the
  // app builds (API responses, printed emails) opens on that host, and Next 16 blocks
  // its dev resources from any origin but localhost: the page renders but never
  // hydrates, so client effects (recordView) and server actions silently don't run.
  // The list REPLACES the default rather than adding to it: leave localhost out and
  // localhost pages reload in an endless loop.
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  // Guest pages render dynamically (cookies + live data); no static optimization expected.
  // Cover uploads round-trip through a Server Action as FormData; the default body
  // limit is 1 MB, so raise it above the 4 MB image cap enforced by validateCoverFile.
  // Vercel's own 4.5 MB request-body cap is the tighter limit in production, which
  // is why the browser shrinks uploads first (src/lib/shrink-image.ts).
  experimental: {
    serverActions: { bodySizeLimit: '6mb' },
  },
  // Nothing under /p/ is listed by search engines (a promise on /trust). The robots
  // meta in the guest page's generateMetadata only covers HTML; this header also
  // covers the non-HTML responses that carry the title and home address — the OG
  // image draws both, calendar.ics contains both. noindex stops listing, not
  // fetching, so share-link unfurls still work.
  //
  // Every page: never framed by another site (clickjacking a host dashboard), no MIME
  // sniffing, and only the origin in the "came from" header. Pages whose URL is a
  // capability (host links, /created, sign-in, email-confirm and unsubscribe
  // links) send no referrer at all, so an older in-app browser that
  // ignores the default can't hand the link to the next site. These entries come
  // after the global one: when two set the same header, Next keeps the last.
  // frame-ancestors only: a full script policy would need a nonce on every page.
  async headers() {
    const noReferrer = [{ key: 'Referrer-Policy', value: 'no-referrer' }]
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      { source: '/p/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] },
      { source: '/p/:slug/host/:path*', headers: noReferrer },
      { source: '/created/:path*', headers: noReferrer },
      { source: '/auth/:path*', headers: noReferrer },
      { source: '/email/:path*', headers: noReferrer },
      { source: '/unsubscribe', headers: noReferrer },
    ]
  },
}

// Server-side Sentry (see src/instrumentation.ts). Wrapping the build lets Sentry
// emit source-mapped stack traces for server components, actions and route
// handlers. Without SENTRY_DSN / an auth token configured (local dev, CI) both
// the SDK and the source-map upload are no-ops.
export default withSentryConfig(nextConfig, {
  silent: true,
  // Don't report Sentry's own build telemetry.
  telemetry: false,
})
