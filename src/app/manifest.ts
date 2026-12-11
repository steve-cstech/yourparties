import type { MetadataRoute } from 'next'

// PWA manifest. Served at /manifest.webmanifest and linked automatically by Next's
// metadata route (no <link rel="manifest"> needed in layout.tsx).
//
// Icons: icon.svg (src/app/icon.svg) is the source of truth; the two PNGs in
// public/icons are rasterised from it because iOS ignores SVG icons. The 512 is
// declared both as `any` and as `maskable` — the logo mark sits inside the middle 80%
// and the background covers the full square, so Android's circle/squircle masks don't
// clip it. After editing icon.svg, re-rasterise both PNGs.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'YourParties · throw a party together',
    short_name: 'YourParties',
    description: 'One link. Everyone pitches in. RSVP, split the bring-list, build the playlist.',
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f2ede7', // --bg
    // --bg, the same as the root layout's viewport themeColor: the meta tag wins
    // once a page loads, so a different colour here would flash on launch.
    theme_color: '#f2ede7',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      // Listed twice on purpose: one entry for launchers that draw the icon as-is,
      // one for Android's masked shapes (the artwork sits inside the middle 80% and
      // the background fills the square, so the mask has nothing to clip).
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
    ],
  }
}
