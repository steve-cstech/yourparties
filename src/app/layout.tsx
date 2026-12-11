import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import { Instrument_Sans, Instrument_Serif } from 'next/font/google'
import { SiteFooter } from '@/components/SiteFooter'
import { ServiceWorkerRegister } from '@/components/ServiceWorkerRegister'
import './globals.css'

// One family for headings and body: the bold weights carry the display type.
// Instrument Sans tops out at 700, so the CSS's 800s render at 700.
const body = Instrument_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-instrument-sans',
  display: 'swap',
})

// The accent: a word or two of a heading set in a light italic serif (`.accent`).
const accent = Instrument_Serif({
  subsets: ['latin'],
  weight: '400',
  style: 'italic',
  variable: '--font-instrument-serif',
  display: 'swap',
})

export const metadata: Metadata = {
  // Absolute URLs for metadata that Next resolves (the opengraph-image siblings),
  // instead of its localhost / VERCEL_URL fallback.
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'),
  title: 'YourParties',
  description: 'One link. Everyone pitches in. Throw a party together.',
  // The manifest and icons come from src/app/manifest.ts + src/app/icon.svg; Next
  // links them automatically. appleWebApp makes an iOS home-screen shortcut open
  // chrome-free, matching the Android standalone display in the manifest.
  appleWebApp: { capable: true, title: 'YourParties', statusBarStyle: 'default' },
}

// viewportFit 'cover' lets the page draw edge to edge on notched phones, so the
// shells and every fixed bar pad themselves by env(safe-area-inset-*) (globals.css).
// colorScheme matches :root's `color-scheme: light` until dark mode is designed;
// themeColor is --bg, so the browser chrome blends into the page.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light',
  themeColor: '#f2ede7',
}

// No global width wrapper — each page owns its width via `.shell` (narrow) or
// `.shell--wide`. The body just carries the warm page background + font vars.
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${accent.variable}`}>
      <body>
        {children}
        <SiteFooter />
        <ServiceWorkerRegister />
      </body>
    </html>
  )
}
