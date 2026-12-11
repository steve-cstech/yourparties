import type { ReactNode } from 'react'
import { formatMonthDay } from '@/lib/datetime'
import type { TemplateKey } from '@/lib/types'
import {
  IconBalloon,
  IconBottle,
  IconBread,
  IconBurger,
  IconCake,
  IconDice,
  IconFlame,
  IconGift,
  IconGlass,
  IconLeaf,
  IconPlate,
  IconSausage,
  IconSparkle,
  IconTree,
  TEMPLATE_ICONS,
  type IconComponent,
} from './icons'

// The top of the invitation card (live page and recap): the host's photo, or —
// for the many parties without one — a band in the occasion's colour patterned
// with the things guests bring to that kind of party. A calendar tile sits on
// it either way (the occasion's icon when there's no date yet).
//
// Server-only markup with no state: the live page and the recap both build it on
// the server and hand it down, so it adds nothing to the guest JS bundle. Purely
// decorative — the date, title and place are all stated in text below it — so
// the whole block is aria-hidden.

export type Occasion = TemplateKey | 'none'

// Three motifs per occasion, drawn from the bring-list icon set.
export const MOTIFS: Record<Occasion, [IconComponent, IconComponent, IconComponent]> = {
  bbq: [IconBurger, IconSausage, IconFlame],
  birthday: [IconCake, IconBalloon, IconGift],
  house_party: [IconGlass, IconBottle, IconBalloon],
  dinner_party: [IconPlate, IconGlass, IconLeaf],
  bring_a_dish: [IconPlate, IconCake, IconLeaf],
  games_night: [IconDice, IconBottle, IconBread],
  kids_party: [IconBalloon, IconCake, IconGift],
  leaving_do: [IconGift, IconGlass, IconCake],
  hen_stag: [IconGlass, IconBalloon, IconGift],
  christmas_do: [IconTree, IconGift, IconGlass],
  bonfire_night: [IconFlame, IconSparkle, IconBottle],
  custom: [IconBalloon, IconGlass, IconGift],
  none: [IconBalloon, IconGlass, IconGift],
}

// One tile of the pattern (user units = CSS px). Each motif turns a little so
// the repeat reads as scattered, not gridded.
const TILE = { w: 148, h: 116 }
const PLACES = [
  { x: 12, y: 12, s: 34, r: -14 },
  { x: 88, y: 8, s: 28, r: 12 },
  { x: 48, y: 64, s: 34, r: 8 },
] as const
const SPARKS = [
  { x: 116, y: 70, s: 20 },
  { x: 6, y: 84, s: 16 },
] as const

function Pattern({ occasion }: { occasion: Occasion }) {
  const id = `occ-pattern-${occasion}`
  return (
    <svg className="occ-pattern" width="100%" height="100%" aria-hidden focusable="false">
      <defs>
        <pattern id={id} width={TILE.w} height={TILE.h} patternUnits="userSpaceOnUse">
          {MOTIFS[occasion].map((Icon, i) => {
            const p = PLACES[i]
            const c = p.s / 2
            return (
              <g key={i} transform={`rotate(${p.r} ${p.x + c} ${p.y + c})`}>
                <Icon x={p.x} y={p.y} width={p.s} height={p.s} />
              </g>
            )
          })}
          {SPARKS.map((p, i) => (
            <IconSparkle key={`s${i}`} x={p.x} y={p.y} width={p.s} height={p.s} />
          ))}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  )
}

export function dateTileIcon(occasion: Occasion): IconComponent {
  return occasion === 'custom' || occasion === 'none' ? IconSparkle : TEMPLATE_ICONS[occasion]
}

function DateTile({
  startsAt,
  occasion,
  timeZone,
}: {
  startsAt: string | null
  occasion: Occasion
  timeZone?: string | null
}) {
  const date = formatMonthDay(startsAt, timeZone)
  if (date) {
    return (
      <span className="invite__date">
        <span className="invite__date-mon">{date.mon}</span>
        <span className="invite__date-day">{date.day}</span>
      </span>
    )
  }
  // No date yet: the occasion's own icon. "Custom" and unknown get a sparkle,
  // not the create form's "+" (which means "add").
  const Icon = dateTileIcon(occasion)
  return (
    <span className="invite__date invite__date--icon">
      <Icon />
    </span>
  )
}

export function InviteMedia({
  templateKey,
  startsAt,
  timeZone,
  photo,
  recap = false,
}: {
  templateKey: TemplateKey | null
  startsAt: string | null
  // The party's zone, for the calendar tile's day (null = UK).
  timeZone?: string | null
  // The cover <img>, or null to draw the occasion band instead.
  photo: ReactNode | null
  recap?: boolean
}) {
  const occasion: Occasion = templateKey ?? 'none'
  const kind = photo ? (recap ? ' invite__media--recap' : '') : ' invite__media--plain'
  return (
    <div className={`invite__media occ occ--${occasion}${kind}`} aria-hidden>
      {photo ?? <Pattern occasion={occasion} />}
      <DateTile startsAt={startsAt} occasion={occasion} timeZone={timeZone} />
    </div>
  )
}
