// The guest-text filter (App Store guideline 1.2). Only guest names go through it: not the host's own text (the host's business), nor song
// titles and artists (real titles carry these words). It is deliberately short: unambiguous slurs (racial,
// homophobic, ableist) and explicit sexual terms. Mild swearing passes, and any
// word that is also a real name or place ("Dick", "Fanny", "Twatt") stays out.
// Whole-word only (a plural "s" is tolerated), case- and accent-folded, never
// other substrings. Obfuscated spellings (punctuation or zero-width characters
// inside a word, letter swaps like "sh1t") are deliberately not caught. Pure: no imports.

export const FRIENDLY_MESSAGE = 'Please keep it friendly'

export const BLOCKED_TERMS = [
  // racial
  'nigger',
  'nigga',
  'spic',
  'gook',
  'wetback',
  'paki',
  // homophobic / transphobic
  'faggot',
  'tranny',
  'trannies', // the plural rule only strips an "s"
  // ableist
  'retard',
  'retarded',
  'spastic',
  // explicit sexual
  'cunt',
  'blowjob',
  'handjob',
  'cumshot',
  'dildo',
  'porn',
] as const

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

const BLOCKED = new Set<string>(BLOCKED_TERMS.map(fold))

export function isFriendly(text: string): boolean {
  return !fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .some((token) => BLOCKED.has(token) || (token.endsWith('s') && BLOCKED.has(token.slice(0, -1))))
}
