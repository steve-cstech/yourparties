// Smaller copies of every cover and wall photo, and the one naming rule that ties
// them to their original. Pure and client-safe — NO runtime imports (a unit test
// reads this file and fails on one) — so the server's delete paths, the pages'
// <img> props and the tests share a single copy of the rule.
//
// The convention: an upload that has variants is stored at a MARKED path,
// `<stem>.r1.jpg` (the original, cleaned JPEG), and each variant sits next to it at
// `<stem>.r1.<name>.<ext>`. An unmarked path (every upload made before variants
// existed: `<id>/cover-<uuid>.jpg`, `<id>/<uuid>.jpg`) has no variants, and every
// helper here treats it exactly as before: the delete removes just that object and
// the page renders just that URL.
//
// `r1` is the version of the variant set. Changing a spec in a way old copies don't
// satisfy means a new tag (`r2`), never editing r1 in place: a stored r1 object's
// siblings must stay findable from its name alone, or deleting it would orphan them.
// So a bump is never just this constant: isMarked, variantOf and imageObjectPaths
// must go on recognising every older tag (with that tag's specs), or each exact-path
// delete of an older upload would leave its public variants behind.

export const VARIANT_TAG = 'r1'

export type VariantKind = 'cover' | 'photo'

export type VariantSpec = {
  /** Part of the object name: `<stem>.r1.<name>.<ext>`. Unique across both kinds. */
  readonly name: string
  readonly format: 'webp' | 'jpeg'
  readonly ext: 'webp' | 'jpg'
  readonly quality: number
  /**
   * The variant's width cap in px, and its srcset `w` descriptor — so it must be the
   * real width: a `fit: 'inside'` variant is resized by width only (no height), never
   * enlarged, whatever the orientation.
   */
  readonly width: number
  /** Set only for a fixed box (`fit: 'cover'`, centre-cropped). */
  readonly height?: number
  readonly fit: 'inside' | 'cover'
  /** Whether the variant belongs in the srcset (the OG card is a fixed-size social image, not a width step). */
  readonly srcset: boolean
}

export const VARIANT_SPECS: Readonly<Record<VariantKind, readonly VariantSpec[]>> = {
  cover: [
    { name: 'w480', format: 'webp', ext: 'webp', quality: 75, width: 480, fit: 'inside', srcset: true },
    { name: 'w960', format: 'webp', ext: 'webp', quality: 75, width: 960, fit: 'inside', srcset: true },
    { name: 'w1600', format: 'webp', ext: 'webp', quality: 75, width: 1600, fit: 'inside', srcset: true },
    // The social card (OG image): JPEG, because not every unfurler reads WebP.
    { name: 'og', format: 'jpeg', ext: 'jpg', quality: 78, width: 1200, height: 630, fit: 'cover', srcset: false },
  ],
  // Wall photos render as square tiles everywhere (object-fit: cover), so the
  // variants are centre-cropped squares; "Download all" keeps the original.
  photo: [
    { name: 's320', format: 'webp', ext: 'webp', quality: 75, width: 320, height: 320, fit: 'cover', srcset: true },
    { name: 's720', format: 'webp', ext: 'webp', quality: 75, width: 720, height: 720, fit: 'cover', srcset: true },
  ],
}

// Built from the tag, so markedPath and isMarked can't disagree. Matched as the
// whole tail of the name: a variant (`….r1.w480.webp`, `….r1.og.jpg`) is never
// itself marked, and a query string or fragment makes a URL read as unmarked
// (legacy), which only ever costs the smaller copies.
const MARK = `.${VARIANT_TAG}.jpg`

/** The stored path of a new original that has variants: `<stem>.r1.jpg`. */
export function markedPath(stem: string): string {
  return `${stem}${MARK}`
}

/** Whether a path (or public URL) names an original stored with variants. */
export function isMarked(pathOrUrl: string): boolean {
  return pathOrUrl.endsWith(MARK)
}

/**
 * The path (or URL — the rule is the same on both) of one variant of a marked
 * original, or null for an unmarked one, which has none.
 */
export function variantOf(pathOrUrl: string, spec: VariantSpec): string | null {
  if (!isMarked(pathOrUrl)) return null
  return `${pathOrUrl.slice(0, -'jpg'.length)}${spec.name}.${spec.ext}`
}

/**
 * Every object that may be stored for one image: the original, plus each variant
 * when it is marked. The ONE list every exact-path delete removes, in one remove()
 * call. Removing a name that isn't there is not an error, so a set that was only
 * partly uploaded is still cleared.
 */
export function imageObjectPaths(path: string, kind: VariantKind): string[] {
  if (!isMarked(path)) return [path]
  return [path, ...VARIANT_SPECS[kind].map((s) => variantOf(path, s) as string)]
}

// Where each image renders, and how wide it draws there — the `sizes` attribute, so
// the browser picks the smallest variant that's sharp. Kept beside the specs: a new
// render site adds a row here, not a literal in a component. Each value is an upper
// bound read off globals.css (an overestimate costs bytes, an underestimate costs
// sharpness); re-check it when that CSS changes. Every site sizes its <img> in CSS,
// so a variant narrower than its descriptor (a small upload, never enlarged) only
// draws softer, never at the wrong size.
export const SIZES = {
  cover: {
    // Guest invitation and recap (.guest-grid .invite__media): full-bleed on a phone,
    // the 560px main column up to 899px, the 440px left column from 900px. Below
    // 900px the box is a fixed 230px tall with object-fit: cover, so a panorama wider
    // than the box's shape draws wider than the box and may come out a little soft —
    // accepted: ordinary 4:3 and 3:2 covers fit by width.
    invite: '(max-width: 559px) 100vw, (max-width: 899px) 560px, 440px',
    // The landing hero's front invitation (.hero-card--front .invite__media): the
    // demo party's cover, 330px wide on a desktop and at most ≈331px on a phone
    // (92% of the ≤360px hand), 16:9 capped at 180px tall.
    hero: '330px',
    // The host dashboard's cover preview (.cover-edit__img): full width in the
    // single-column settings below 900px; from 900px half of the ≤840px panel
    // (.host-cols, 1fr 1fr) less the card's padding, ≈380px.
    hostPreview: '(max-width: 899px) 100vw, 400px',
    // The /created share card's thumbnail (.share-card__thumb, 64×48; 56×42 below 400px).
    thumb: '64px',
  },
  photo: {
    // Recap wall (.photo-grid.photo-grid--recap, pinned in css-photo-grid.test.ts):
    // four columns with an 8px gap from 900px, the first tile two by two; two columns
    // below. Desktop: a ≈626px wall gives ≈150px tiles and a ≈308px first tile.
    // Below 900px the wall is the card's width (main is capped at 560px), so a tile
    // is about half the screen, up to ≈250px.
    wall: '(max-width: 559px) 50vw, (max-width: 899px) 250px, 160px',
    wallFirst: '(max-width: 559px) 50vw, (max-width: 899px) 250px, 320px',
    // The host dashboard's moderation grid (.host-photos, minmax(88px, 1fr)): ≈88–136px.
    host: '136px',
    // The report page and the admin queue (.report-photo, max 220px).
    report: '220px',
  },
} as const

export type CoverSite = keyof typeof SIZES.cover
export type PhotoSite = keyof typeof SIZES.photo

export type ImgProps = { src: string; srcSet?: string; sizes?: string }

function imgProps(url: string, kind: VariantKind, sizes: string): ImgProps {
  if (!isMarked(url)) return { src: url }
  const srcSet = VARIANT_SPECS[kind]
    .filter((s) => s.srcset)
    .map((s) => `${variantOf(url, s)} ${s.width}w`)
    .join(', ')
  // `src` stays the original JPEG: the fallback for a browser without srcset.
  return { src: url, srcSet, sizes }
}

/** `<img>` props for a cover's public URL. An unmarked (legacy) URL gets `{ src }` only. */
export function coverImgProps(url: string, site: CoverSite): ImgProps {
  return imgProps(url, 'cover', SIZES.cover[site])
}

/** `<img>` props for a wall photo's public URL. An unmarked (legacy) URL gets `{ src }` only. */
export function photoImgProps(url: string, site: PhotoSite): ImgProps {
  return imgProps(url, 'photo', SIZES.photo[site])
}

/** The cover for the OG card: its 1200×630 JPEG variant when marked, else the original. */
export function ogCoverSrc(url: string): string {
  const og = VARIANT_SPECS.cover.find((s) => s.name === 'og') as VariantSpec
  return variantOf(url, og) ?? url
}
