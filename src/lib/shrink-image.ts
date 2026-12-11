import { IMAGE_MAX_EDGE, MAX_INPUT_PIXELS, UPLOAD_MAX_BYTES, UPLOAD_MAX_LABEL, UPLOAD_MIME_ALLOW } from './limits'

// Browser-side shrink for cover and photo uploads, so a phone photo fits under
// Vercel's 4.5 MB request-body cap instead of failing with a raw 413. This is only
// about size: the server's prepareUpload (src/lib/image.ts) still decodes and
// re-encodes every file, and that decode is the real content check. It also strips
// EXIF, bakes in the orientation and caps the long edge, so a file that already
// fits (fitsAsIs) goes up untouched rather than paying for a canvas re-encode.
//
// Client-safe: browser APIs only, no server imports. The decode/encode needs a DOM;
// fitsAsIs, overPixelLimit, fitWithin and firstUnder are pure so the unit tests can cover them.

export const UPLOAD_QUALITY_STEPS = [0.9, 0.8, 0.7, 0.6, 0.5, 0.4] as const

const TOO_LARGE = `That image is too large (max ${UPLOAD_MAX_LABEL}). Try a smaller copy.`

export type ShrinkResult = { ok: true; file: File } | { ok: false; error: string }

/** Already uploadable: non-empty, within the cap, and a type the server accepts. */
export function fitsAsIs(file: { size: number; type: string }): boolean {
  return (
    file.size > 0 &&
    file.size <= UPLOAD_MAX_BYTES &&
    (UPLOAD_MIME_ALLOW as readonly string[]).includes(file.type)
  )
}

/** More pixels than the server will decode (prepareUpload refuses it), however small the file. */
export function overPixelLimit(width: number, height: number): boolean {
  return width * height > MAX_INPUT_PIXELS
}

/** Scale to fit a square of maxEdge, never enlarging (sharp's `fit: 'inside'`). */
export function fitWithin(width: number, height: number, maxEdge: number = IMAGE_MAX_EDGE) {
  const long = Math.max(width, height)
  if (long <= maxEdge) return { width, height }
  const scale = maxEdge / long
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** Encode at each quality in turn and return the first result within maxBytes. */
export async function firstUnder(
  encode: (quality: number) => Promise<Blob | null>,
  maxBytes: number = UPLOAD_MAX_BYTES,
  steps: readonly number[] = UPLOAD_QUALITY_STEPS,
): Promise<Blob | null> {
  for (const q of steps) {
    const blob = await encode(q)
    if (blob && blob.size <= maxBytes) return blob
  }
  return null
}

const jpgName = (name: string) => `${name.replace(/\.[^./]+$/, '') || 'photo'}.jpg`

// A file the browser can't decode (HEIC in Chrome, say) goes up untouched if it's
// already small enough, so the server gives its usual answer; a big one is refused
// here, because sending it would only hit the 413.
const unshrunk = (file: File): ShrinkResult =>
  file.size <= UPLOAD_MAX_BYTES ? { ok: true, file } : { ok: false, error: TOO_LARGE }

/**
 * Pass a file that already fits (and is within the server's pixel limit) straight
 * through; otherwise re-encode it to JPEG
 * with its long edge capped at IMAGE_MAX_EDGE, stepping the quality down until it
 * is under UPLOAD_MAX_BYTES.
 */
export async function shrinkForUpload(file: File): Promise<ShrinkResult> {
  const asIs = fitsAsIs(file)
  let bitmap: ImageBitmap
  try {
    // Bake the EXIF orientation into the pixels: the canvas output carries no EXIF.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    // Can't decode here: a file that fits goes up untouched and the server decides.
    return asIs ? { ok: true, file } : unshrunk(file)
  }
  try {
    // A small file can still be an enormous canvas (a stitched panorama, a huge
    // flat PNG) that the server refuses: only one within the pixel limit goes as is.
    if (asIs && !overPixelLimit(bitmap.width, bitmap.height)) return { ok: true, file }
    const { width, height } = fitWithin(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return unshrunk(file)
    // JPEG has no alpha; white matches the server's flatten() rather than black.
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(bitmap, 0, 0, width, height)
    const blob = await firstUnder(
      (quality) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality)),
    )
    if (!blob) return unshrunk(file)
    return { ok: true, file: new File([blob], jpgName(file.name), { type: 'image/jpeg' }) }
  } finally {
    bitmap.close()
  }
}
