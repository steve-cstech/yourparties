import { androidAppLinksFromEnv, assetLinks } from '@/lib/app-links'

// Android's App Links verifier fetches this over https and follows no redirect.
// 404 until the app's package and signing fingerprints are configured (see
// src/lib/app-links.ts).
export const dynamic = 'force-dynamic'

export function GET(): Response {
  const android = androidAppLinksFromEnv(process.env)
  if (!android) return new Response('Not found', { status: 404 })
  return Response.json(assetLinks(android), {
    headers: { 'cache-control': 'public, max-age=3600' },
  })
}
