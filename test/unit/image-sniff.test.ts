import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { normalizeImage, prepareUpload, sniffImageType } from '@/lib/image'

// The upload check reads the file's own first bytes: the declared MIME type is the
// client's claim, and sharp will happily render an SVG (slowly) if handed one.

const solid = (format: 'jpeg' | 'png' | 'webp') =>
  sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } })
    [format]()
    .toBuffer()

// A small SVG whose render is expensive: a huge canvas behind a stack of blurs.
const heavySvg = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="6000" height="6000"><defs><filter id="f">` +
    '<feGaussianBlur stdDeviation="400"/>'.repeat(20) +
    `</filter></defs><rect width="6000" height="6000" filter="url(#f)"/></svg>`,
)

describe('sniffImageType', () => {
  it('names real JPEG, PNG and WebP bytes', async () => {
    expect(sniffImageType(await solid('jpeg'))).toBe('jpeg')
    expect(sniffImageType(await solid('png'))).toBe('png')
    expect(sniffImageType(await solid('webp'))).toBe('webp')
  })

  it('refuses SVG, GIF, HEIC-ish and empty input', () => {
    expect(sniffImageType(heavySvg)).toBeNull()
    expect(sniffImageType(Buffer.from('GIF89a......'))).toBeNull()
    expect(sniffImageType(Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]))).toBeNull()
    expect(sniffImageType(new Uint8Array())).toBeNull()
  })
})

describe('an SVG labelled as an image type', () => {
  it('is refused before sharp renders it', async () => {
    const file = new File([new Uint8Array(heavySvg)], 'cover.png', { type: 'image/png' })
    const started = Date.now()
    const res = await prepareUpload(file, 'cover')
    expect(res).toEqual({ ok: false, error: "That file isn't a readable image." })
    expect(Date.now() - started).toBeLessThan(500)
  })

  it('a PNG signature on bytes that decode as something else is refused', async () => {
    // A PNG header followed by an SVG body: the signature check passes, sharp's own
    // format reading must agree, or the file is refused.
    const spoof = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), heavySvg])
    const res = await normalizeImage(new Blob([new Uint8Array(spoof)], { type: 'image/png' }))
    expect(res.ok).toBe(false)
  })

  it('real images still pass', async () => {
    for (const format of ['jpeg', 'png', 'webp'] as const) {
      const res = await normalizeImage(new Blob([new Uint8Array(await solid(format))], { type: `image/${format}` }))
      expect(res.ok).toBe(true)
    }
  })
})
