import { appleAppSiteAssociation, iosAppLinksFromEnv } from '@/lib/app-links'

// Apple fetches this through its CDN, over https, and refuses a redirect, so it
// is served directly at the canonical www host with no extension. 404 until the
// app's identifiers are configured (see src/lib/app-links.ts).
export const dynamic = 'force-dynamic'

export function GET(): Response {
  const ios = iosAppLinksFromEnv(process.env)
  if (!ios) return new Response('Not found', { status: 404 })
  return Response.json(appleAppSiteAssociation(ios), {
    headers: { 'cache-control': 'public, max-age=3600' },
  })
}
