import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  SIZES,
  VARIANT_SPECS,
  VARIANT_TAG,
  coverImgProps,
  imageObjectPaths,
  isMarked,
  markedPath,
  ogCoverSrc,
  photoImgProps,
  variantOf,
} from '@/lib/image-variants'

const BASE = 'https://x.supabase.co/storage/v1/object/public'
const spec = (kind: 'cover' | 'photo', name: string) => VARIANT_SPECS[kind].find((s) => s.name === name)!

describe('the variant specs', () => {
  it('match the plan: three WebP cover widths plus a 1200×630 JPEG OG card, two square WebP photo crops', () => {
    expect(VARIANT_TAG).toBe('r1')
    expect(VARIANT_SPECS.cover.map((s) => [s.name, s.format, s.quality, s.width, s.height ?? null, s.fit])).toEqual([
      ['w480', 'webp', 75, 480, null, 'inside'],
      ['w960', 'webp', 75, 960, null, 'inside'],
      ['w1600', 'webp', 75, 1600, null, 'inside'],
      ['og', 'jpeg', 78, 1200, 630, 'cover'],
    ])
    expect(VARIANT_SPECS.photo.map((s) => [s.name, s.format, s.quality, s.width, s.height, s.fit])).toEqual([
      ['s320', 'webp', 75, 320, 320, 'cover'],
      ['s720', 'webp', 75, 720, 720, 'cover'],
    ])
  })

  it('give every variant a unique name and an extension that matches its format', () => {
    const all = [...VARIANT_SPECS.cover, ...VARIANT_SPECS.photo]
    expect(new Set(all.map((s) => s.name)).size).toBe(all.length)
    for (const s of all) expect(s.ext).toBe(s.format === 'jpeg' ? 'jpg' : 'webp')
  })

  // `width` is the srcset w descriptor, so a fit-inside variant is capped by width
  // alone: a height there would let a portrait come out narrower than its label.
  it('cap fit-inside variants by width only, and give fixed boxes both sides', () => {
    for (const s of [...VARIANT_SPECS.cover, ...VARIANT_SPECS.photo]) {
      if (s.fit === 'inside') expect(s.height).toBeUndefined()
      else expect(s.height).toBeGreaterThan(0)
    }
  })
})

describe('the marker', () => {
  it('marks a stem as <stem>.r1.jpg', () => {
    expect(markedPath('p1/cover-abc')).toBe('p1/cover-abc.r1.jpg')
    expect(isMarked(markedPath('p1/cover-abc'))).toBe(true)
    expect(markedPath('p1/cover-abc').endsWith(`.${VARIANT_TAG}.jpg`)).toBe(true)
  })

  it('reads only an anchored .r1.jpg tail as marked', () => {
    expect(isMarked('p1/cover-abc.r1.jpg')).toBe(true)
    expect(isMarked(`${BASE}/party-covers/p1/cover-abc.r1.jpg`)).toBe(true)
    // Legacy uploads: no marker.
    expect(isMarked('p1/cover-abc.jpg')).toBe(false)
    expect(isMarked('p1/0b7c.jpg')).toBe(false)
    // The marker elsewhere in the name, or not the whole tail.
    expect(isMarked('p1/x.r1.jpg.jpg')).toBe(false)
    expect(isMarked('p1/x.r1.jpgx')).toBe(false)
    expect(isMarked('p1/xr1.jpg')).toBe(false)
    expect(isMarked('p1/x.r2.jpg')).toBe(false)
    expect(isMarked('p1/x.R1.JPG')).toBe(false)
    // A query string or fragment falls through to legacy.
    expect(isMarked('p1/x.r1.jpg?v=2')).toBe(false)
    expect(isMarked('p1/x.r1.jpg#a')).toBe(false)
  })

  it('never reads a variant as a marked original', () => {
    for (const s of [...VARIANT_SPECS.cover, ...VARIANT_SPECS.photo]) {
      expect(isMarked(variantOf('p1/x.r1.jpg', s)!)).toBe(false)
    }
  })
})

describe('variant paths', () => {
  it('sit beside the original as <stem>.r1.<name>.<ext>', () => {
    expect(variantOf('p1/cover-abc.r1.jpg', spec('cover', 'w480'))).toBe('p1/cover-abc.r1.w480.webp')
    expect(variantOf('p1/cover-abc.r1.jpg', spec('cover', 'og'))).toBe('p1/cover-abc.r1.og.jpg')
    expect(variantOf('p1/abc.r1.jpg', spec('photo', 's720'))).toBe('p1/abc.r1.s720.webp')
  })

  it('a legacy path has no variants', () => {
    expect(variantOf('p1/cover-abc.jpg', spec('cover', 'w480'))).toBeNull()
  })

  it('imageObjectPaths lists the original and every variant of a marked cover', () => {
    expect(imageObjectPaths('p1/cover-abc.r1.jpg', 'cover')).toEqual([
      'p1/cover-abc.r1.jpg',
      'p1/cover-abc.r1.w480.webp',
      'p1/cover-abc.r1.w960.webp',
      'p1/cover-abc.r1.w1600.webp',
      'p1/cover-abc.r1.og.jpg',
    ])
  })

  it('imageObjectPaths lists the original and both crops of a marked photo', () => {
    expect(imageObjectPaths('p1/abc.r1.jpg', 'photo')).toEqual(['p1/abc.r1.jpg', 'p1/abc.r1.s320.webp', 'p1/abc.r1.s720.webp'])
  })

  it('imageObjectPaths leaves a legacy path exactly as today: just itself', () => {
    expect(imageObjectPaths('p1/cover-abc.jpg', 'cover')).toEqual(['p1/cover-abc.jpg'])
    expect(imageObjectPaths('p1/abc.jpg', 'photo')).toEqual(['p1/abc.jpg'])
    expect(imageObjectPaths('p1/abc.png', 'photo')).toEqual(['p1/abc.png'])
  })
})

describe('render props', () => {
  const cover = `${BASE}/party-covers/p1/cover-abc.r1.jpg`
  const photo = `${BASE}/party-photos/p1/abc.r1.jpg`

  it('a marked cover gets the WebP widths as a srcset, the site\'s sizes, and the original as src', () => {
    expect(coverImgProps(cover, 'invite')).toEqual({
      src: cover,
      srcSet: [
        `${BASE}/party-covers/p1/cover-abc.r1.w480.webp 480w`,
        `${BASE}/party-covers/p1/cover-abc.r1.w960.webp 960w`,
        `${BASE}/party-covers/p1/cover-abc.r1.w1600.webp 1600w`,
      ].join(', '),
      sizes: '(max-width: 559px) 100vw, (max-width: 899px) 560px, 440px',
    })
    // The OG card is not a width step.
    expect(coverImgProps(cover, 'thumb').srcSet).not.toContain('.og.')
    expect(coverImgProps(cover, 'thumb').sizes).toBe(SIZES.cover.thumb)
  })

  it('a marked photo gets the square crops as a srcset', () => {
    expect(photoImgProps(photo, 'wallFirst')).toEqual({
      src: photo,
      srcSet: `${BASE}/party-photos/p1/abc.r1.s320.webp 320w, ${BASE}/party-photos/p1/abc.r1.s720.webp 720w`,
      sizes: SIZES.photo.wallFirst,
    })
  })

  it('a legacy URL falls through to { src } alone, at every site', () => {
    const legacyCover = `${BASE}/party-covers/p1/cover-abc.jpg`
    const legacyPhoto = `${BASE}/party-photos/p1/abc.jpg`
    for (const site of Object.keys(SIZES.cover) as (keyof typeof SIZES.cover)[]) {
      expect(coverImgProps(legacyCover, site)).toEqual({ src: legacyCover })
    }
    for (const site of Object.keys(SIZES.photo) as (keyof typeof SIZES.photo)[]) {
      expect(photoImgProps(legacyPhoto, site)).toEqual({ src: legacyPhoto })
    }
    // Not our storage at all (a seeded demo cover): untouched.
    expect(coverImgProps('https://images.example.com/a.jpg', 'invite')).toEqual({ src: 'https://images.example.com/a.jpg' })
  })

  it('every sizes value is a non-empty attribute string', () => {
    for (const v of [...Object.values(SIZES.cover), ...Object.values(SIZES.photo)]) expect(v).toMatch(/\S/)
  })

  it('ogCoverSrc picks the 1200×630 JPEG for a marked cover and the original otherwise', () => {
    expect(ogCoverSrc(cover)).toBe(`${BASE}/party-covers/p1/cover-abc.r1.og.jpg`)
    const legacy = `${BASE}/party-covers/p1/cover-abc.jpg`
    expect(ogCoverSrc(legacy)).toBe(legacy)
  })
})

describe('image-variants.ts stays pure', () => {
  it('has no runtime imports (client pages and the server share it)', () => {
    const src = readFileSync(fileURLToPath(new URL('../../src/lib/image-variants.ts', import.meta.url)), 'utf8')
    const fromClauses = src.match(/\b(?:import|export)\s[^'";]*?\bfrom\s*['"][^'"]+['"]/g) ?? []
    const bare = src.match(/^\s*import\s*['"][^'"]+['"]/gm) ?? []
    const dynamic = src.match(/\b(?:import|require)\s*\([^)]*\)/g) ?? []
    expect([...fromClauses.filter((s) => !/^(?:import|export)\s+type\s/.test(s)), ...bare, ...dynamic]).toEqual([])
  })
})
