// Espresso, ported from the tokens at the top of src/app/globals.css. Keep them in step.
export const colors = {
  bg: '#f2ede7',
  card: '#ffffff',
  ink: '#24140d',
  muted: '#6b5d53',
  line: '#ddd5c9',
  accentMid: '#f5a524',
  accentOn: '#24140d',
  accentTint: '#fde8bf',
  pop: '#b42a24',
  // The instant tint of a pressed row (--press on the web).
  press: '#e9e1d6',
} as const

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const
export const radius = { sm: 8, md: 12, lg: 16 } as const
export const type = { title: 28, heading: 20, body: 16, small: 14, label: 15 } as const
