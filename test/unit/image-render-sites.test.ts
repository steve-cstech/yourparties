import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Every page that draws a stored cover or wall photo goes through the helpers in
// image-variants.ts, so a marked upload is served from its smaller copies (srcset +
// sizes) and the OG card from its 1200×630 JPEG. Reads the source: these are Server
// and client components the node runner can't render, and the OG route's image fetch
// is refused for the local storage address (127.0.0.1) in dev, so the wiring is
// pinned here and the rendered OG image is checked on a Vercel preview.

const src = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf8')

const SITES: { file: string; uses: RegExp[] }[] = [
  // The live invite's cover: the <InviteMedia> with no `recap` prop. Anchored to it,
  // so the recap's copy below can't stand in for it.
  {
    file: 'app/p/[slug]/page.tsx',
    uses: [
      /<InviteMedia\s+templateKey=\{party\.template_key\}\s+startsAt=\{party\.starts_at\}\s+timeZone=\{tz\}\s+photo=\{[^<]*<img \{\.\.\.coverImgProps\(party\.cover_image_url, 'invite'\)\}[^>]*fetchPriority="high"/,
    ],
  },
  // The recap's cover is built in the same page and handed to PartyRecap as `media`.
  {
    file: 'app/p/[slug]/page.tsx',
    uses: [/recap\s+photo=\{\s+party\.cover_image_url \? \(\s+<img \{\.\.\.coverImgProps\(party\.cover_image_url, 'invite'\)\}[^>]*fetchPriority="high"/],
  },
  // PartyRecap only places the `media` it's given; listed so the raw-src check below covers it.
  { file: 'components/PartyRecap.tsx', uses: [] },
  { file: 'app/created/[hostToken]/page.tsx', uses: [/coverImgProps\(party\.cover_image_url, 'thumb'\)/] },
  {
    file: 'components/HostAdmin.tsx',
    uses: [/coverImgProps\(details\.cover_image_url, 'hostPreview'\)/, /photoImgProps\(p\.image_url, 'host'\)/],
  },
  { file: 'components/PhotoWall.tsx', uses: [/photoImgProps\(p\.image_url, i === 0 \? 'wallFirst' : 'wall'\)/] },
  { file: 'app/p/[slug]/report/page.tsx', uses: [/photoImgProps\(reported\.image_url, 'report'\)/] },
  { file: 'components/AdminReports.tsx', uses: [/photoImgProps\(photoUrl, 'report'\)/] },
  { file: 'app/page.tsx', uses: [/\{\.\.\.coverImgProps\(demo\.cover, 'hero'\)\}[^>]*fetchPriority="high"/] },
  { file: 'app/p/[slug]/opengraph-image.tsx', uses: [/src=\{ogCoverSrc\(party\.cover_image_url\)\}/] },
]

describe('image render sites', () => {
  for (const { file, uses } of SITES) {
    it(`${file} renders stored images through the variant helpers`, () => {
      const text = src(file)
      for (const re of uses) expect(text).toMatch(re)
      // No stored URL straight into an <img src>.
      expect(text).not.toMatch(/src=\{[^}]*(cover_image_url|coverImageUrl|image_url|photoUrl|demo\.cover)\s*\}/)
    })
  }

  it('"Download all" still saves the original, not a variant', () => {
    expect(src('components/PhotoWall.tsx')).toMatch(/a\.href = `\$\{p\.image_url\}/)
  })
})
