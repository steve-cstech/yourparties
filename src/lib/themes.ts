import type { TemplateKey } from './types'


// The invitation's colours: the dark gradient behind the guest page's cover band and
// the OG invite card, with light ink over it. Every party uses this one look
// (Espresso). No 'server-only' import: pure data, read by the Node OG route.
//
// The page's accent tokens (--accent-ink, --accent-mid …) live on :root in
// globals.css; test/unit/themes.test.ts checks their contrast there.
export const ESPRESSO = {
  bgFrom: '#1f120c', // gradient start (top-left)
  bgTo: '#4a2e1f', // gradient end (bottom-right)
  accent: '#f0d9b5', // pill / highlight
  ink: '#fbf6ef', // primary text on the gradient
  sub: '#dccdbd', // secondary text
}

// Each occasion's colours, shared by the guest page's no-photo cover band
// (the `.occ--<key>` rules in globals.css, which must carry the same values; a
// test reads them) and the OG invite card.
//   a      — the band's bright end
//   deep   — the band's dark end, the date tile's month strip and the card's
//            "Going" pill (both white text)
//   motif  — the patterned icons, over the band
// 'none' (no template) and 'custom' keep the espresso look.
export type OccasionColours = { a: string; deep: string; motif: string }
export const OCCASION_COLOURS: Record<TemplateKey | 'none', OccasionColours> = {
  none: { a: '#4a2e1f', deep: '#1f120c', motif: 'rgba(255, 255, 255, 0.26)' },
  custom: { a: '#4a2e1f', deep: '#1f120c', motif: 'rgba(255, 255, 255, 0.26)' },
  bbq: { a: '#c8541f', deep: '#8a3010', motif: 'rgba(255, 222, 190, 0.46)' },
  birthday: { a: '#c73a5c', deep: '#8f1f40', motif: 'rgba(255, 214, 226, 0.46)' },
  house_party: { a: '#6a3f9c', deep: '#43246b', motif: 'rgba(232, 214, 255, 0.42)' },
  dinner_party: { a: '#8a2a3c', deep: '#561525', motif: 'rgba(255, 220, 214, 0.4)' },
  bring_a_dish: { a: '#5a8a3e', deep: '#335a24', motif: 'rgba(236, 255, 214, 0.44)' },
  games_night: { a: '#22707f', deep: '#11454f', motif: 'rgba(210, 248, 255, 0.4)' },
  kids_party: { a: '#eba030', deep: '#9a520c', motif: 'rgba(255, 255, 255, 0.6)' },
  leaving_do: { a: '#33568c', deep: '#1d355e', motif: 'rgba(214, 228, 255, 0.4)' },
  hen_stag: { a: '#d65c80', deep: '#9e3557', motif: 'rgba(255, 230, 238, 0.52)' },
  christmas_do: { a: '#2f7448', deep: '#1b4a2d', motif: 'rgba(255, 196, 186, 0.48)' },
  bonfire_night: { a: '#3a2a55', deep: '#191028', motif: 'rgba(245, 166, 76, 0.65)' },
}
