// Accent shades and soft tints with legible initials (each pair holds 4.5:1). Shared by the host
// roster, the guest page's host-updates strip and the who's-coming pills so
// a name keeps the same colour on every surface it appears on.
export const AVATAR_TINTS: [string, string][] = [
  ['var(--tint-sand)', 'var(--ink)'],
  ['var(--accent-mid)', 'var(--accent-on)'],
  ['var(--tint-go)', '#2f5233'],
  ['var(--accent-tint)', 'var(--accent-ink)'],
  ['#ebe3dd', '#4a2e1f'],
]

export function avatarStyle(name: string): { background: string; color: string } {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h + name.charCodeAt(i)) % AVATAR_TINTS.length
  const [background, color] = AVATAR_TINTS[h]
  return { background, color }
}

export function initialOf(name: string, fallback = '?'): string {
  return name.trim().charAt(0).toUpperCase() || fallback
}
