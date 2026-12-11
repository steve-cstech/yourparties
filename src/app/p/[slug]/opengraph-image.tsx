import type React from 'react'
import { ImageResponse } from 'next/og'
import { getPartyPublic, countAttending, awaitingDateVote } from '@/lib/parties'
import { whenOrTbd } from '@/lib/date-vote-text'
import { formatMonthDay, formatWhen } from '@/lib/datetime'
import { OCCASION_COLOURS } from '@/lib/themes'
import { ogCoverSrc } from '@/lib/image-variants'
import { MOTIFS, dateTileIcon, type Occasion } from '@/components/InviteMedia'
import { IconSparkle } from '@/components/icons'
import { INK, MARK, cardFonts } from '@/lib/og-card'

// Dynamic social invite card for /p/[slug]. Every share into a chat unfurls as a
// designed invite instead of a bare URL — the #1 acquisition surface. It is the
// guest page's invitation card in miniature, so the chat preview and the page a
// guest lands on look like one thing: the cover photo, or the occasion's
// patterned band (InviteMedia's colours and motifs), the calendar tile on its
// edge, then the title and facts on paper.
//
// IMPORTANT: stay on the Node runtime (the default). supabaseServer() imports the
// `server-only` secret-key client, which will NOT load on the edge runtime — do not
// set `export const runtime = 'edge'`.
//
// Only guest-slug (public capability) data goes in the image: getPartyPublic is the
// explicit column allow-list, and countAttending is scoped by the derived party_id.
// The host token never touches this payload.

export const alt = "You're invited"
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

// params is a Promise in Next 15; awaiting a plain object is also safe.
export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const party = await getPartyPublic(slug)

  // Missing party → still return a valid, branded card (never fail the image).
  const title = party?.title ?? 'YourParties'
  // While the guests vote on the date, the card says "Date to be decided".
  const when = party ? whenOrTbd(formatWhen(party.starts_at, party.time_zone), await awaitingDateVote(party)) : null
  const where = party?.location_text ?? null

  // Live headcount is best-effort; platforms cache OG aggressively so it's a
  // point-in-time number, not a live counter — fall back to headcount_est, else omit.
  let attending = 0
  try {
    if (party) attending = await countAttending(party.id)
  } catch {
    attending = 0
  }
  const goingLabel =
    attending > 0 ? `${attending} going so far` : party?.headcount_est != null ? `${party.headcount_est} invited` : null

  const occasion: Occasion = party?.template_key ?? 'none'
  const colours = OCCASION_COLOURS[occasion]
  const date = formatMonthDay(party?.starts_at, party?.time_zone)
  const TileIcon = dateTileIcon(occasion)
  const titleSize = title.length > 52 ? 56 : title.length > 30 ? 64 : 76

  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
        background: INK.paper,
        color: INK.ink,
        fontFamily: 'Instrument Sans',
      }}
    >
      {/* The band: the host's photo, or the occasion's colour and motifs. */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: `${BAND}px`,
          display: 'flex',
          overflow: 'hidden',
          background: `linear-gradient(140deg, ${colours.a}, ${colours.deep})`,
        }}
      >
        {party?.cover_image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={ogCoverSrc(party.cover_image_url)}
            width={1200}
            height={BAND}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <Pattern occasion={occasion} motif={colours.motif} />
        )}
      </div>

      {/* The calendar tile on the band's edge (the occasion icon with no date). */}
      <div
        style={{
          position: 'absolute',
          left: '72px',
          top: `${BAND - 80}px`,
          width: '132px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'stretch',
          background: '#ffffff',
          borderRadius: '26px',
          border: `2px solid ${INK.line}`,
          boxShadow: '0 4px 8px rgba(36, 20, 13, 0.08), 0 20px 40px -20px rgba(36, 20, 13, 0.4)',
          overflow: 'hidden',
        }}
      >
        {date ? (
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              background: colours.deep,
              color: '#ffffff',
              fontSize: '26px',
              fontWeight: 700,
              letterSpacing: '2px',
              padding: '8px 0 6px',
            }}
          >
            {date.mon}
          </div>
        ) : null}
        {date ? (
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              fontSize: '66px',
              fontWeight: 700,
              letterSpacing: '-1px',
              lineHeight: 1,
              padding: '12px 0 16px',
            }}
          >
            {date.day}
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              height: '128px',
            }}
          >
            <TileIcon width={64} height={64} stroke={colours.deep} />
          </div>
        )}
      </div>

      {/* Title, facts, then the headcount and the brand. */}
      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '92px 72px 44px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div
            style={{
              // Two lines at most (titles run to 120 characters); "…" past that.
              display: 'block',
              lineClamp: 2,
              fontSize: `${titleSize}px`,
              fontWeight: 700,
              lineHeight: 1.04,
              letterSpacing: '-2px',
            }}
          >
            {title}
          </div>
          {(when || where) && (
            <div
              style={{
                display: 'flex',
                gap: '18px',
                fontSize: '34px',
                fontWeight: 600,
                color: INK.muted,
              }}
            >
              {when ? <div style={{ display: 'flex' }}>{when}</div> : null}
              {when && where ? <div style={{ display: 'flex' }}>·</div> : null}
              {where ? <div style={{ display: 'flex' }}>{where}</div> : null}
            </div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          {goingLabel ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                padding: '12px 26px',
                borderRadius: '999px',
                background: colours.deep,
                color: '#ffffff',
                fontSize: '30px',
                fontWeight: 700,
              }}
            >
              {goingLabel}
            </div>
          ) : (
            <div style={{ display: 'flex' }} />
          )}
          {/* The mark, its circle gaps in the paper colour. Inline attributes, not
                the Logo component — ImageResponse doesn't apply the stylesheet. */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <svg width="44" height="33" viewBox="0 0 58 44">
              <g stroke={INK.paper} strokeWidth="3">
                <circle cx="16" cy="26" r="14" fill={MARK.red} />
                <circle cx="42" cy="26" r="14" fill={MARK.green} />
                <circle cx="29" cy="16" r="14" fill={MARK.gold} />
              </g>
            </svg>
            <div
              style={{
                display: 'flex',
                fontSize: '30px',
                fontWeight: 700,
                letterSpacing: '-0.5px',
              }}
            >
              YourParties
            </div>
          </div>
        </div>
      </div>
    </div>,
    { ...size, fonts: await cardFonts() },
  )
}

const BAND = 240

// InviteMedia's pattern at 1.5×, as positioned icons: ImageResponse can't be
// trusted with an SVG <pattern> of nested icons, so the repeat is laid out here.
const SCALE = 1.5
const TILE = { w: 148 * SCALE, h: 116 * SCALE }
const PLACES = [
  { x: 12, y: 12, s: 34, r: -14 },
  { x: 88, y: 8, s: 28, r: 12 },
  { x: 48, y: 64, s: 34, r: 8 },
]
const SPARKS = [
  { x: 116, y: 70, s: 20 },
  { x: 6, y: 84, s: 16 },
]

function Pattern({ occasion, motif }: { occasion: Occasion; motif: string }) {
  const marks: React.ReactNode[] = []
  for (let row = 0; row * TILE.h < BAND; row++) {
    for (let col = 0; col * TILE.w < 1200; col++) {
      const ox = col * TILE.w
      const oy = row * TILE.h
      MOTIFS[occasion].forEach((Icon, i) => {
        const p = PLACES[i]
        marks.push(
          <div
            key={`${row}-${col}-${i}`}
            style={{
              position: 'absolute',
              left: `${ox + p.x * SCALE}px`,
              top: `${oy + p.y * SCALE}px`,
              display: 'flex',
              transform: `rotate(${p.r}deg)`,
            }}
          >
            <Icon width={p.s * SCALE} height={p.s * SCALE} stroke={motif} />
          </div>,
        )
      })
      SPARKS.forEach((p, i) => {
        marks.push(
          <div
            key={`${row}-${col}-s${i}`}
            style={{
              position: 'absolute',
              left: `${ox + p.x * SCALE}px`,
              top: `${oy + p.y * SCALE}px`,
              display: 'flex',
            }}
          >
            <IconSparkle width={p.s * SCALE} height={p.s * SCALE} stroke={motif} />
          </div>,
        )
      })
    }
  }
  return <>{marks}</>
}
