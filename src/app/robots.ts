import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/site-url'

// /robots.txt. Keeps crawlers out of routes with nothing to index (the APIs, the
// sign-in returns, email links, the founder's admin, the account pages, and the
// /created/<host token> page). Party pages (/p/*) are deliberately NOT blocked: they
// carry noindex (page meta + X-Robots-Tag), and a crawler blocked from fetching one
// can't read that and may list its bare URL if someone links it publicly. Nor is
// /.well-known (app links) or /llms.txt. Pinned by test/unit/seo.test.ts.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/', '/auth/', '/admin', '/account/', '/email/', '/created/', '/unsubscribe'],
    },
    sitemap: `${siteUrl()}/sitemap.xml`,
  }
}
