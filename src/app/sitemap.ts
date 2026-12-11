import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/site-url'

// /sitemap.xml: the public pages only. Never a party page — they are noindex, a
// promise on /trust. Each page here also names itself canonical in its metadata;
// test/unit/seo.test.ts keeps the two lists equal.
const PAGES: { path: string; priority: number; changeFrequency: 'weekly' | 'monthly' | 'yearly' }[] = [
  { path: '', priority: 1, changeFrequency: 'weekly' },
  { path: '/create', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/trust', priority: 0.5, changeFrequency: 'monthly' },
  { path: '/assistants', priority: 0.5, changeFrequency: 'monthly' },
  { path: '/support', priority: 0.4, changeFrequency: 'monthly' },
  { path: '/privacy', priority: 0.2, changeFrequency: 'yearly' },
  { path: '/terms', priority: 0.2, changeFrequency: 'yearly' },
]

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map(({ path, priority, changeFrequency }) => ({
    url: `${siteUrl()}${path}`,
    changeFrequency,
    priority,
  }))
}
