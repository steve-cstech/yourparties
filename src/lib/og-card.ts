import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// Shared by the social preview images (src/app/opengraph-image.tsx and
// src/app/p/[slug]/opengraph-image.tsx). Server-only in practice: it reads font files.

// The page's own colours (globals.css --paper, --ink, --muted, --line-soft).
export const INK = {
  paper: '#f7f3ee',
  ink: '#24140d',
  muted: '#6b5d53',
  line: '#e9e2d7',
}

// The logo mark's three circles (Logo.tsx).
export const MARK = { red: '#b42a24', green: '#3f6a44', gold: '#e2a24a' }

// The page's typeface (Instrument Sans, OFL — assets/fonts/OFL.txt) in the two
// weights the cards use (it has no 800, like the page); without them ImageResponse has
// one regular weight and every heading renders thin. Static .woff files (ImageResponse
// can't read woff2 or variable fonts), read once per instance from the deployment.
let fontsOnce: Promise<{ name: string; data: Buffer; weight: 600 | 700; style: 'normal' }[]> | null = null
export function cardFonts() {
  fontsOnce ??= Promise.all(
    ([600, 700] as const).map(async (weight) => ({
      name: 'Instrument Sans',
      data: await readFile(join(process.cwd(), `assets/fonts/instrument-sans-latin-${weight}-normal.woff`)),
      weight,
      style: 'normal' as const,
    })),
  )
  return fontsOnce
}
