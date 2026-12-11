import { describe, it, expect } from 'vitest'
import { fitsAsIs, fitWithin, firstUnder, overPixelLimit, UPLOAD_QUALITY_STEPS } from '@/lib/shrink-image'
import { IMAGE_MAX_EDGE, MAX_INPUT_PIXELS, UPLOAD_MAX_BYTES } from '@/lib/limits'
import { MAX_INPUT_PIXELS as SERVER_MAX_INPUT_PIXELS } from '@/lib/image'
import { COVER_MAX_BYTES } from '@/lib/validation'

// The canvas half of shrinkForUpload needs a browser; these cover the sizing rules
// it is built from.

describe('upload size cap', () => {
  it('stays below Vercel’s 4.5 MB request-body limit', () => {
    expect(COVER_MAX_BYTES).toBe(UPLOAD_MAX_BYTES)
    expect(UPLOAD_MAX_BYTES).toBeLessThan(4.5 * 1024 * 1024)
  })
})

describe('fitsAsIs', () => {
  const MB = 1024 * 1024

  it('passes a small JPEG, PNG or WebP through, up to exactly the cap', () => {
    expect(fitsAsIs({ size: MB, type: 'image/jpeg' })).toBe(true)
    expect(fitsAsIs({ size: MB, type: 'image/png' })).toBe(true)
    expect(fitsAsIs({ size: MB, type: 'image/webp' })).toBe(true)
    expect(fitsAsIs({ size: UPLOAD_MAX_BYTES, type: 'image/jpeg' })).toBe(true)
  })

  it('sends anything else through the canvas: HEIC, one byte over the cap, an empty file', () => {
    expect(fitsAsIs({ size: MB, type: 'image/heic' })).toBe(false)
    expect(fitsAsIs({ size: UPLOAD_MAX_BYTES + 1, type: 'image/jpeg' })).toBe(false)
    expect(fitsAsIs({ size: 0, type: 'image/jpeg' })).toBe(false)
  })
})

describe('fitWithin', () => {
  it('caps the long edge like prepareUpload (4000x3000 -> 2400x1800)', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: IMAGE_MAX_EDGE, height: 1800 })
    expect(fitWithin(3000, 4000)).toEqual({ width: 1800, height: IMAGE_MAX_EDGE })
  })

  it('never enlarges', () => {
    expect(fitWithin(300, 200)).toEqual({ width: 300, height: 200 })
    expect(fitWithin(IMAGE_MAX_EDGE, 10)).toEqual({ width: IMAGE_MAX_EDGE, height: 10 })
  })

  it('keeps a very thin image at least 1px wide', () => {
    expect(fitWithin(48000, 2)).toEqual({ width: IMAGE_MAX_EDGE, height: 1 })
  })
})

describe('firstUnder', () => {
  const sized = (bytes: number) => new Blob([new Uint8Array(bytes)])

  it('steps the quality down until the encode fits', async () => {
    const tried: number[] = []
    const out = await firstUnder(async (q) => {
      tried.push(q)
      return sized(q > 0.7 ? 5_000 : 1_000)
    }, 2_000)
    expect(tried).toEqual([0.9, 0.8, 0.7])
    expect(out?.size).toBe(1_000)
  })

  it('stops at the first quality that fits', async () => {
    const tried: number[] = []
    await firstUnder(async (q) => (tried.push(q), sized(10)), 2_000)
    expect(tried).toEqual([UPLOAD_QUALITY_STEPS[0]])
  })

  it('returns null when nothing fits, or the encoder fails', async () => {
    expect(await firstUnder(async () => sized(5_000), 2_000)).toBeNull()
    expect(await firstUnder(async () => null, 2_000)).toBeNull()
  })
})

describe('overPixelLimit', () => {
  it('is the same 40-megapixel limit the server enforces', () => {
    expect(MAX_INPUT_PIXELS).toBe(40_000_000)
    expect(SERVER_MAX_INPUT_PIXELS).toBe(MAX_INPUT_PIXELS)
  })

  it('lets an ordinary phone photo through, up to exactly the limit', () => {
    expect(overPixelLimit(4000, 3000)).toBe(false)
    expect(overPixelLimit(8000, 5000)).toBe(false)
    expect(overPixelLimit(10_000, 4_000)).toBe(false)
  })

  it('flags anything over it, even a tiny file of an enormous canvas', () => {
    expect(overPixelLimit(10_000, 4_001)).toBe(true)
    expect(overPixelLimit(20_000, 20_000)).toBe(true)
    expect(overPixelLimit(40_001, 1_000)).toBe(true)
  })
})
