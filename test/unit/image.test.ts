import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { makeVariants, normalizeImage, prepareUpload, IMAGE_MAX_EDGE } from '@/lib/image'
import { VARIANT_SPECS } from '@/lib/image-variants'

// normalizeImage is the only thing standing between a phone photo's GPS tag and a
// public bucket, so these build real images in-process and inspect what comes out.

const blob = (buf: Buffer, type = 'image/jpeg') => new Blob([new Uint8Array(buf)], { type })

const solid = (width: number, height: number, alpha = false) =>
  sharp({
    create: {
      width,
      height,
      channels: alpha ? 4 : 3,
      background: alpha ? { r: 255, g: 0, b: 0, alpha: 0 } : { r: 200, g: 100, b: 50 },
    },
  })

async function normalized(buf: Buffer, type?: string) {
  const res = await normalizeImage(blob(buf, type))
  if (!res.ok) throw new Error(res.error)
  return res
}

describe('normalizeImage', () => {
  it('strips EXIF, including GPS', async () => {
    const input = await solid(64, 48)
      .withExif({
        IFD0: { Make: 'PhoneCo', Model: 'Snap 9' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1', GPSLongitudeRef: 'W', GPSLongitude: '0/1 7/1 0/1' },
      })
      .jpeg()
      .toBuffer()
    // Precondition: the fixture really carries EXIF, so the assertion below can fail.
    expect((await sharp(input).metadata()).exif).toBeDefined()

    const out = await normalized(input)
    expect(out.contentType).toBe('image/jpeg')
    expect(out.ext).toBe('jpg')
    const meta = await sharp(out.bytes).metadata()
    expect(meta.exif).toBeUndefined()
    expect(meta.xmp).toBeUndefined()
  })

  it('bakes in EXIF orientation (6 = rotate 90°) and drops the tag', async () => {
    const input = await solid(80, 40).withMetadata({ orientation: 6 }).jpeg().toBuffer()
    expect((await sharp(input).metadata()).orientation).toBe(6)

    const meta = await sharp((await normalized(input)).bytes).metadata()
    expect(meta.width).toBe(40)
    expect(meta.height).toBe(80)
    expect(meta.orientation).toBeUndefined()
  })

  it('turns a transparent PNG into an opaque JPEG', async () => {
    const input = await solid(32, 32, true).png().toBuffer()
    const meta = await sharp((await normalized(input, 'image/png')).bytes).metadata()
    expect(meta.format).toBe('jpeg')
    expect(meta.hasAlpha).toBe(false)
  })

  it('refuses bytes that are not an image, whatever the declared type', async () => {
    const res = await normalizeImage(blob(Buffer.from('definitely not a jpeg'.repeat(50))))
    expect(res).toEqual({ ok: false, error: "That file isn't a readable image." })
  })

  it('refuses a decompression bomb with a size message, not "unreadable"', async () => {
    // 42 MP. The limit is read from the header, so a flat, barely-compressed PNG is
    // enough — no need to pay for a real 42 MP JPEG encode on every run.
    const huge = await solid(7000, 6000).png({ compressionLevel: 0 }).toBuffer()
    const res = await normalizeImage(blob(huge))
    expect(res).toEqual({ ok: false, error: 'That photo is too large (over 40 megapixels). Try a smaller copy.' })
  })

  it('caps the long edge and never enlarges', async () => {
    const big = await sharp((await normalized(await solid(4000, 3000).jpeg().toBuffer())).bytes).metadata()
    expect(big.width).toBe(IMAGE_MAX_EDGE)
    expect(big.height).toBe(1800)

    const small = await sharp((await normalized(await solid(300, 200).jpeg().toBuffer())).bytes).metadata()
    expect(small.width).toBe(300)
    expect(small.height).toBe(200)
  })
})

describe('prepareUpload', () => {
  it('runs the cheap File checks before decoding', async () => {
    expect(await prepareUpload(null, 'cover')).toEqual({ ok: false, error: 'Pick an image to upload.' })
    const gif = new File([new Uint8Array([1])], 'x.gif', { type: 'image/gif' })
    expect(await prepareUpload(gif, 'photo')).toEqual({ ok: false, error: 'Use a JPEG, PNG, or WebP image.' })
  })

  it('returns re-encoded bytes for a real image', async () => {
    const png = await solid(40, 30).png().toBuffer()
    const res = await prepareUpload(new File([new Uint8Array(png)], 'x.png', { type: 'image/png' }), 'cover')
    expect(res.ok && (await sharp(res.bytes).metadata()).format).toBe('jpeg')
  })

  it('returns one variant per spec of the kind, in spec order', async () => {
    const jpg = await solid(400, 300).jpeg().toBuffer()
    for (const kind of ['cover', 'photo'] as const) {
      const res = await prepareUpload(new File([new Uint8Array(jpg)], 'x.jpg', { type: 'image/jpeg' }), kind)
      if (!res.ok) throw new Error(res.error)
      expect(res.kind).toBe(kind)
      expect(res.variants.map((v) => v.spec)).toEqual(VARIANT_SPECS[kind])
    }
  })

  it('makes no variants from bytes that fail the decode', async () => {
    const junk = new File([new Uint8Array(Buffer.from('not an image'.repeat(20)))], 'x.jpg', { type: 'image/jpeg' })
    expect(await prepareUpload(junk, 'photo')).toEqual({ ok: false, error: "That file isn't a readable image." })
  })
})

// The variants are made from normalizeImage's output, so these feed them a cleaned
// JPEG the way prepareUpload does, and check every spec's real dimensions/format.
describe('makeVariants', () => {
  const clean = async (buf: Buffer) => (await normalized(buf)).bytes
  const meta = (b: Buffer) => sharp(b).metadata()

  it('matches every spec for a large landscape cover: widths exact, OG 1200×630 JPEG', async () => {
    const vs = await makeVariants(await clean(await solid(2400, 1600).jpeg().toBuffer()), 'cover')
    const got = await Promise.all(vs.map(async (v) => ({ name: v.spec.name, type: v.contentType, ...pick(await meta(v.bytes)) })))
    expect(got).toEqual([
      { name: 'w480', type: 'image/webp', format: 'webp', width: 480, height: 320 },
      { name: 'w960', type: 'image/webp', format: 'webp', width: 960, height: 640 },
      { name: 'w1600', type: 'image/webp', format: 'webp', width: 1600, height: 1067 },
      { name: 'og', type: 'image/jpeg', format: 'jpeg', width: 1200, height: 630 },
    ])
  })

  // The srcset `w` descriptor is the spec width: a portrait cover must be resized by
  // width only, not held down by its height (fit-inside on a box would give 1067 wide).
  it('resizes a portrait cover by width only, so the srcset descriptors are true', async () => {
    const vs = await makeVariants(await clean(await solid(1600, 2400).jpeg().toBuffer()), 'cover')
    const byName = Object.fromEntries(await Promise.all(vs.map(async (v) => [v.spec.name, pick(await meta(v.bytes))])))
    expect(byName.w480).toMatchObject({ width: 480, height: 720 })
    expect(byName.w960).toMatchObject({ width: 960, height: 1440 })
    expect(byName.w1600).toMatchObject({ width: 1600, height: 2400 })
  })

  it('crops photos to WebP squares', async () => {
    const vs = await makeVariants(await clean(await solid(2000, 1200).jpeg().toBuffer()), 'photo')
    const got = await Promise.all(vs.map(async (v) => ({ name: v.spec.name, ...pick(await meta(v.bytes)) })))
    expect(got).toEqual([
      { name: 's320', format: 'webp', width: 320, height: 320 },
      { name: 's720', format: 'webp', width: 720, height: 720 },
    ])
  })

  it('never enlarges: a small source keeps its width, and a crop keeps its ratio at the size it can fill', async () => {
    const cover = await makeVariants(await clean(await solid(300, 200).jpeg().toBuffer()), 'cover')
    const c = Object.fromEntries(await Promise.all(cover.map(async (v) => [v.spec.name, pick(await meta(v.bytes))])))
    expect(c.w480).toMatchObject({ width: 300, height: 200 })
    expect(c.w1600).toMatchObject({ width: 300, height: 200 })
    // 1200×630 scaled by min(300/1200, 200/630) = 0.25 → 300×158.
    expect(c.og).toMatchObject({ width: 300, height: 158 })

    const photo = await makeVariants(await clean(await solid(500, 300).jpeg().toBuffer()), 'photo')
    const p = Object.fromEntries(await Promise.all(photo.map(async (v) => [v.spec.name, pick(await meta(v.bytes))])))
    expect(p.s320).toMatchObject({ width: 300, height: 300 })
    expect(p.s720).toMatchObject({ width: 300, height: 300 })
  })

  it('carries no EXIF/GPS, and the orientation is already baked in', async () => {
    const input = await solid(1200, 600)
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer()
    expect((await meta(input)).exif).toBeDefined()
    const prepared = await prepareUpload(new File([new Uint8Array(input)], 'x.jpg', { type: 'image/jpeg' }), 'cover')
    if (!prepared.ok) throw new Error(prepared.error)
    for (const v of prepared.variants) {
      const m = await meta(v.bytes)
      expect(m.exif).toBeUndefined()
      expect(m.xmp).toBeUndefined()
      expect(m.orientation).toBeUndefined()
    }
    // Rotated 90°: the 1200×600 landscape is now 600×1200 portrait, so the width-only
    // variant is 480×960, not 480×240.
    const w480 = prepared.variants.find((v) => v.spec.name === 'w480')!
    expect(pick(await meta(w480.bytes))).toMatchObject({ width: 480, height: 960 })
  })
})

function pick(m: { format?: string; width?: number; height?: number }) {
  return { format: m.format, width: m.width, height: m.height }
}
