// Generates the app icons and store graphics from src/app/icon.svg (the source of truth).
// Run from the repo root: node scripts/app-icons.mjs
import fs from 'node:fs'
import sharp from 'sharp'

const BG = '#f2ede7'
const svg = fs.readFileSync('src/app/icon.svg', 'utf8')
// One source for the geometry: the three circle lines of icon.svg.
const circles = svg.match(/<circle [^>]*\/>/g)
if (circles?.length !== 3) throw new Error('expected three circles in src/app/icon.svg')

const MARK_W = 58
const MARK_H = 44

const GAP = 1.5 // half of icon.svg's stroke-width: the gap between circles
const geo = circles.map((c) => {
  const n = (re) => Number(c.match(re)[1])
  return { cx: n(/\bcx="([^"]*)"/), cy: n(/\bcy="([^"]*)"/), r: n(/\br="([^"]*)"/), fill: c.match(/fill="([^"]*)"/)[1] }
})

/**
 * The mark alone, `width` px wide, on a transparent ground. The gap between circles is
 * cut out with masks (not a background-coloured stroke, which would ring the outside
 * edge). Each circle loses the ones drawn after it, grown by the gap, as icon.svg's
 * stroke does. `flat` fills every circle one colour with no gaps (a silhouette).
 */
function mark(width, { flat } = {}) {
  const s = width / MARK_W
  const height = Math.round(MARK_H * s)
  const defs = []
  const body = geo.map((g, i) => {
    const cut = flat ? [] : geo.slice(i + 1)
    let mask = ''
    if (cut.length) {
      defs.push(
        `<mask id="m${i}" maskUnits="userSpaceOnUse" x="-10" y="-10" width="80" height="70"><rect x="-10" y="-10" width="80" height="70" fill="#fff"/>${cut
          .map((h) => `<circle cx="${h.cx}" cy="${h.cy}" r="${h.r + GAP}" fill="#000"/>`)
          .join('')}</mask>`,
      )
      mask = ` mask="url(#m${i})"`
    }
    return `<circle cx="${g.cx}" cy="${g.cy}" r="${g.r}" fill="${flat ?? g.fill}"${mask}/>`
  })
  return {
    height,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${MARK_W} ${MARK_H}"><defs>${defs.join('')}</defs>${body.join('')}</svg>`,
  }
}

const png = (buf) => sharp(buf)
const out = (file, img) => img.png().toFile(file).then(() => console.log('wrote', file))

const onCanvas = async (size, markWidth) => {
  const m = mark(markWidth)
  return sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: Buffer.from(m.svg), left: Math.round((size - markWidth) / 2), top: Math.round((size - m.height) / 2) }])
}

await out('mobile/assets/icon.png', sharp(Buffer.from(svg), { density: 72 * 2 }).resize(1024, 1024).flatten({ background: BG }).removeAlpha())

await out('mobile/assets/adaptive-icon.png', await onCanvas(1024, Math.round(1024 * 0.6)))

const splash = mark(400)
await out('mobile/assets/splash-icon.png', png(Buffer.from(splash.svg)))

// Android draws notification icons from the alpha channel only: a white silhouette.
const silhouette = mark(80, { flat: '#ffffff' })
await out(
  'mobile/assets/notification-icon.png',
  sharp({ create: { width: 96, height: 96, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([
    { input: Buffer.from(silhouette.svg), left: 8, top: Math.round((96 - silhouette.height) / 2) },
  ]),
)

await out('docs/store/assets/play-icon-512.png', sharp(Buffer.from(svg), { density: 72 * 2 }).resize(512, 512).flatten({ background: BG }).removeAlpha())

// Starting point for the Play feature graphic, not final art.
const fm = mark(300)
const feature = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="500" viewBox="0 0 1024 500">
<rect width="1024" height="500" fill="${BG}"/>
<g transform="translate(60 ${Math.round((500 - fm.height) / 2)})">${fm.svg}</g>
<text x="420" y="278" font-family="Georgia, serif" font-size="96" fill="#2b1d14">YourParties</text>
</svg>`
await out('docs/store/assets/feature-graphic.png', sharp(Buffer.from(feature)).flatten({ background: BG }))

// The emails' logo (src/lib/email.ts, EMAIL_MARK_URL): the mark at 3× its 34×26 size,
// flattened onto the cream page so mail apps that drop transparency still show it right.
const em = mark(102)
fs.mkdirSync('public/brand', { recursive: true })
await out('public/brand/email-mark.png', png(Buffer.from(em.svg)).flatten({ background: BG }).removeAlpha())
