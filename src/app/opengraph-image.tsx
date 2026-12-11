import { ImageResponse } from 'next/og'
import { INK, MARK, cardFonts } from '@/lib/og-card'

// The social preview for the landing page and every other page without its own
// (/trust, /create, /support, …). Party pages keep their own invite card
// (p/[slug]/opengraph-image.tsx). Static: no party data, no capabilities, so it is
// safe on /created/<host token> too. The words are the landing hero's.

export const alt = 'YourParties: throw a party, together'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

const PILLS = [
  // White on the red and green; ink on the gold, which is too light for white text.
  { label: 'RSVP', colour: MARK.red, text: '#ffffff' },
  { label: 'Bring list', colour: MARK.green, text: '#ffffff' },
  { label: 'Playlist', colour: MARK.gold, text: INK.ink },
]

export default async function Image() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '72px 80px',
        background: INK.paper,
        color: INK.ink,
        fontFamily: 'Instrument Sans',
      }}
    >
      {/* The mark and name, as in the page header. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '18px' }}>
        <svg width="72" height="55" viewBox="0 0 58 44">
          <g stroke={INK.paper} strokeWidth="3">
            <circle cx="16" cy="26" r="14" fill={MARK.red} />
            <circle cx="42" cy="26" r="14" fill={MARK.green} />
            <circle cx="29" cy="16" r="14" fill={MARK.gold} />
          </g>
        </svg>
        <div style={{ display: 'flex', fontSize: '44px', fontWeight: 700, letterSpacing: '-1px' }}>
          YourParties
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '22px' }}>
        <div style={{ display: 'flex', fontSize: '92px', fontWeight: 700, lineHeight: 1, letterSpacing: '-3px' }}>
          Throw a party, together.
        </div>
        <div style={{ display: 'flex', fontSize: '34px', fontWeight: 600, color: INK.muted, lineHeight: 1.3 }}>
          One link your guests open to RSVP, claim what to bring and add to the playlist.
        </div>
      </div>

      <div style={{ display: 'flex', gap: '16px' }}>
        {PILLS.map((p) => (
          <div
            key={p.label}
            style={{
              display: 'flex',
              padding: '12px 28px',
              borderRadius: '999px',
              background: p.colour,
              color: p.text,
              fontSize: '30px',
              fontWeight: 700,
            }}
          >
            {p.label}
          </div>
        ))}
      </div>
    </div>,
    { ...size, fonts: await cardFonts() },
  )
}
