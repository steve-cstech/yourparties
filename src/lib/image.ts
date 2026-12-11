import 'server-only'
import sharp from 'sharp'
import { IMAGE_MAX_EDGE, MAX_INPUT_PIXELS } from './limits'
import { validateCoverFile } from './validation'
import { VARIANT_SPECS, type VariantKind, type VariantSpec } from './image-variants'
import { reportError } from './monitoring'

// Every upload (cover + photo wall) goes through prepareUpload before it reaches a
// public bucket — it's the only thing that hands back uploadable bytes, so "never
// upload the raw File" is structural, not a convention. The re-encode does two jobs:
//
// 1. Privacy. Phone photos carry EXIF — including GPS — and the buckets are public.
//    sharp strips ALL metadata (EXIF/GPS/XMP) and converts to sRGB by default; we
//    never call withMetadata()/keepExif(), so nothing survives. .rotate() first
//    bakes the EXIF orientation into the pixels, or stripped photos would render
//    sideways.
// 2. Content check. validateCoverFile only trusts the MIME type the client
//    declared, so the first bytes are read too (sniffImageType) and must be a
//    JPEG, PNG or WebP signature before sharp sees them: sharp also renders SVG and
//    other formats, and a few hundred bytes of SVG can hold a worker for minutes.
//    Decoding is then the real proof the bytes are an image.
//
// Output is always JPEG: renders everywhere (including the OG card), and flatten()
// gives transparent PNGs a white background instead of black.
//
// prepareUpload then makes the smaller copies the pages serve (VARIANT_SPECS in
// image-variants.ts) FROM that cleaned JPEG, never from the raw input: the metadata
// is already gone and the orientation already baked in, so no variant can carry a
// GPS tag or render sideways, and there is still only one decode of untrusted bytes.

// The long-edge cap lives in limits.ts so the browser's pre-upload shrink matches it.
export { IMAGE_MAX_EDGE }
// Decompression-bomb guard (the number lives in limits.ts, beside the browser's
// matching check). Checked from the header before decoding pixels, and again by
// sharp's limitInputPixels as the backstop.
export { MAX_INPUT_PIXELS }

export type NormalizedImage =
  | { ok: true; bytes: Buffer; contentType: 'image/jpeg'; ext: 'jpg' }
  | { ok: false; error: string }

/** One smaller copy, named by its spec (its object path is `variantOf(original, spec)`). */
export type ImageVariant = { spec: VariantSpec; bytes: Buffer; contentType: 'image/webp' | 'image/jpeg' }

export type PreparedImage =
  | { ok: true; bytes: Buffer; contentType: 'image/jpeg'; ext: 'jpg'; kind: VariantKind; variants: ImageVariant[] }
  | { ok: false; error: string }

const UNREADABLE = "That file isn't a readable image."

export type SniffedType = 'jpeg' | 'png' | 'webp'

/** The image type named by the file's first bytes, or null for anything else. */
export function sniffImageType(b: Uint8Array): SniffedType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (
    b.length >= 8 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  ) {
    return 'png'
  }
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to))
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp'
  return null
}
// The variants are made from bytes that already decoded once, so a failure there is
// ours (sharp, memory), not the file's: say so, and don't send them picking another.
export const VARIANTS_FAILED = "Couldn't process that image just now. Please try again."

/**
 * The upload entry point — the ONLY way to uploadable bytes: cheap size/type
 * pre-check, then the real decode and re-encode, then the variants for `kind`.
 * Store the result with uploadImageSet (storage.ts), which puts every object in the
 * bucket or none.
 */
export async function prepareUpload(file: unknown, kind: VariantKind): Promise<PreparedImage> {
  const v = validateCoverFile(file)
  if (!v.ok) return v
  const img = await normalizeImage(v.file)
  if (!img.ok) return img
  try {
    return { ...img, kind, variants: await makeVariants(img.bytes, kind) }
  } catch (err) {
    // The cleaned JPEG decoded once already, so this is a server fault: monitoring
    // hears about it, and the guest/host is told to try again, not that the file is bad.
    reportError('image', 'making variants failed', { err, extra: { kind }, throttle: 'image:variants' })
    return { ok: false, error: VARIANTS_FAILED }
  }
}

/**
 * Every variant of one image, from the already-cleaned JPEG (normalizeImage's
 * output). Never enlarges:
 * - `fit: 'inside'` (cover widths) is resized by WIDTH ONLY, so the variant is
 *   exactly `spec.width` wide whatever the orientation (a portrait cover isn't held
 *   down by its height) — the srcset `w` descriptor stays true. A source narrower
 *   than the spec keeps its own width.
 * - `fit: 'cover'` (the OG card, the square photo tiles) is centre-cropped to the
 *   spec's aspect ratio; a source smaller than the box gets the largest box of that
 *   ratio it can fill, not an upscale.
 */
export async function makeVariants(normalized: Buffer, kind: VariantKind): Promise<ImageVariant[]> {
  const { width: srcW = 0, height: srcH = 0 } = await sharp(normalized).metadata()
  return Promise.all(
    VARIANT_SPECS[kind].map(async (spec) => {
      let pipeline = sharp(normalized)
      if (spec.fit === 'inside') {
        pipeline = pipeline.resize({ width: spec.width, fit: 'inside', withoutEnlargement: true })
      } else {
        const h = spec.height as number
        const scale = Math.min(1, srcW / spec.width, srcH / h)
        pipeline = pipeline.resize({
          width: Math.max(1, Math.round(spec.width * scale)),
          height: Math.max(1, Math.round(h * scale)),
          fit: 'cover',
          position: 'centre',
        })
      }
      const bytes =
        spec.format === 'webp'
          ? await pipeline.webp({ quality: spec.quality }).toBuffer()
          : await pipeline.jpeg({ quality: spec.quality, mozjpeg: true }).toBuffer()
      return { spec, bytes, contentType: spec.format === 'webp' ? ('image/webp' as const) : ('image/jpeg' as const) }
    }),
  )
}

export async function normalizeImage(file: Blob): Promise<NormalizedImage> {
  try {
    const input = Buffer.from(await file.arrayBuffer())
    const sniffed = sniffImageType(input)
    if (!sniffed) return { ok: false, error: UNREADABLE }
    // Header-only read. A real 48/50 MP phone photo isn't "unreadable" — say why.
    // sharp must agree with the signature, so a file can't open as one format and
    // decode as another.
    const { width = 0, height = 0, format } = await sharp(input).metadata()
    if (format !== sniffed) return { ok: false, error: UNREADABLE }
    if (width * height > MAX_INPUT_PIXELS) {
      return { ok: false, error: 'That photo is too large (over 40 megapixels). Try a smaller copy.' }
    }
    const bytes = await sharp(input, {
      limitInputPixels: MAX_INPUT_PIXELS,
      // Deliberately looser than sharp's default ('warning'): phone cameras often
      // write slightly truncated JPEGs that decode fine. Non-images still fail.
      failOn: 'error',
    })
      .rotate()
      .resize({ width: IMAGE_MAX_EDGE, height: IMAGE_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer()
    return { ok: true, bytes, contentType: 'image/jpeg', ext: 'jpg' }
  } catch {
    return { ok: false, error: UNREADABLE }
  }
}
