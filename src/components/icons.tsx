import type { ReactNode, SVGProps } from 'react'
import type { TemplateKey } from '@/lib/types'
import { guessItemIcon, type ItemIconKey } from '@/lib/item-icons'

// Consistent 24px line icons (1.8px round caps). currentColor so surfaces control
// the color.
function base(props: SVGProps<SVGSVGElement>) {
  return {
    width: 22,
    height: 22,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    ...props,
  }
}

export type IconComponent = (props: SVGProps<SVGSVGElement>) => ReactNode

export function IconLink(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M10.5 13.5a4 4 0 0 0 5.66 0l3.34-3.34a4 4 0 1 0-5.66-5.66l-1.6 1.6" />
      <path d="M13.5 10.5a4 4 0 0 0-5.66 0L4.5 13.84a4 4 0 1 0 5.66 5.66l1.6-1.6" />
    </svg>
  )
}

// Fallback for a bring-list item we can't guess: a small plate with a fork and
// knife. The old concentric-circle target glyph lived here — nothing renders it
// as a target today, so it was replaced rather than kept alongside.
export function IconPlate(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="5" />
      <path d="M2.5 3.5v4a1.5 1.5 0 0 0 3 0v-4M4 3.5v17" />
      <path d="M21.5 20.5v-17c-1.6 1-2.5 2.8-2.5 5v3.5h2.5" />
    </svg>
  )
}

export function IconCalendar(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </svg>
  )
}

export function IconPin(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" />
      <circle cx="12" cy="10" r="2.3" />
    </svg>
  )
}

export function IconPeople(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <circle cx="9" cy="8.5" r="3.2" />
      <path d="M3 19.5c.6-3.3 3-5 6-5s5.4 1.7 6 5" />
      <path d="M15.5 5.6a3 3 0 0 1 0 5.8M17.5 14.8c1.8.6 3 2.2 3.4 4.7" />
    </svg>
  )
}

export function IconNote(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M9 18V5.5l10-2V16" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </svg>
  )
}

export function IconQuestion(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M9.2 9a3 3 0 0 1 5.8 1c0 2-3 2.6-3 4.5" />
      <path d="M12 18.2h.01" />
    </svg>
  )
}

export function IconList(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M9 6.5h11M9 12h11M9 17.5h11" />
      <path d="M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" />
    </svg>
  )
}

// Host tab bar (mobile): Overview and Settings glyphs.
export function IconTarget(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

export function IconGear(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" />
    </svg>
  )
}

export function IconChevron(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="m9.5 6 6 6-6 6" />
    </svg>
  )
}

export function IconBottle(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M10 2.8h4M10.5 2.8v4.4c0 .9-.6 1.5-1.3 2.2A4 4 0 0 0 8 12.3V20a1.5 1.5 0 0 0 1.5 1.5h5A1.5 1.5 0 0 0 16 20v-7.7a4 4 0 0 0-1.2-2.9c-.7-.7-1.3-1.3-1.3-2.2V2.8" />
      <path d="M8 14h8" />
    </svg>
  )
}

export function IconCake(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M4 20.5h16M5 20.5v-7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7" />
      <path d="M5 15.5c1.2 1 2.3 1 3.5 0s2.3-1 3.5 0 2.3 1 3.5 0 2.3-1 3.5 0" />
      <path d="M12 11.5V8M12 5.5c-.8-.8-.8-1.8 0-2.7.8.9.8 1.9 0 2.7Z" />
    </svg>
  )
}

export function IconFlame(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M12 21.5c-3.6 0-6-2.4-6-5.6 0-3.6 3-5.4 3.6-9 1.8 1.2 2.6 3 2.6 4.6 1-.6 1.6-1.8 1.8-3 2 1.8 4 4.4 4 7.4 0 3.2-2.4 5.6-6 5.6Z" />
    </svg>
  )
}

export function IconGift(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <rect x="3.5" y="8" width="17" height="4.5" rx="1" />
      <path d="M5 12.5v7.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7.5M12 8v13" />
      <path d="M12 8C10.5 5 7 4.5 7 6.4 7 8 10 8 12 8Zm0 0c1.5-3 5-3.5 5-1.6C17 8 14 8 12 8Z" />
    </svg>
  )
}

export function IconCutlery(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M7 3v7M4.5 3v4.5A2.5 2.5 0 0 0 7 10a2.5 2.5 0 0 0 2.5-2.5V3M7 10v11" />
      <path d="M17.5 21V3c-2 1.2-3 3.6-3 6.5v3.5h3" />
    </svg>
  )
}

export function IconGrill(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M4 10h16a8 8 0 0 1-16 0Z" />
      <path d="M8.5 17.2 7 21.5M15.5 17.2l1.5 4.3M12 18v3.5" />
      <path d="M9 3.5c-.7.8-.7 1.7 0 2.5M12 3c-.7.9-.7 1.9 0 3M15 3.5c-.7.8-.7 1.7 0 2.5" />
    </svg>
  )
}

export function IconHouse(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M3.5 11 12 4l8.5 7" />
      <path d="M5.5 9.5V20h13V9.5" />
      <path d="M10 20v-5.5h4V20" />
    </svg>
  )
}

export function IconDice(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <rect x="4" y="4" width="16" height="16" rx="3.5" />
      <path d="M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01" strokeWidth={2.6} />
    </svg>
  )
}

export function IconBalloon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M12 15.5c-3.3 0-5.5-3-5.5-6.3a5.5 5.5 0 0 1 11 0c0 3.3-2.2 6.3-5.5 6.3Z" />
      <path d="m11 15.5-.8 1.5h3.6l-.8-1.5M12 17c0 2 2 2 1 4.5" />
    </svg>
  )
}

// Bring-list icon set. Sub-paths that carry their own strokeWidth are the
// seeds/bubbles dots — texture at 24px, so keep them.
export function IconBurger(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M4.5 10.5a7.5 5.5 0 0 1 15 0Z" />
      <path d="M4 13.5h16" />
      <path d="M5 16.5h14v1a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-1Z" />
      <path d="M9 7.5h.01M12 6.5h.01M15 7.5h.01" strokeWidth={2.4} />
    </svg>
  )
}

// Hot dog: long pill bun, sausage ends poking out.
export function IconSausage(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M5 13Q12 5.5 19 13a2.25 2.25 0 0 1 0 4.5Q12 10 5 17.5a2.25 2.25 0 0 1 0-4.5Z" />
      <path d="M10.2 9.4l-.5 3.4M13.8 9.4l.5 3.4" />
      <path d="M3.2 15.4l-1.2-.4M20.8 15.4l1.2-.4" />
    </svg>
  )
}

// Bun: dome on a flat base, three seeds.
export function IconBread(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M3.5 14.5a8.5 7 0 0 1 17 0Z" />
      <path d="M4 14.5v2.5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2.5" />
      <path d="M9 10.5h.01M12 9h.01M15 10.5h.01" strokeWidth={2.4} />
    </svg>
  )
}

export function IconLeaf(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M5 19C5 10 10.5 5 20 5c0 9.5-5 15-15 14Z" />
      <path d="M5 19c3-4.5 6.5-8 11-10.5" />
    </svg>
  )
}

// Champagne flute.
export function IconGlass(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M9.5 2.5h5l-.5 8.5a2 2 0 0 1-4 0l-.5-8.5Z" />
      <path d="M12 13v7.5M8.5 21h7" />
      <path d="M11 5.5h.01M13 7.5h.01M11.5 9.5h.01" strokeWidth={2} />
    </svg>
  )
}

export function IconIce(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M12 3 20 7.5v9L12 21 4 16.5v-9L12 3Z" />
      <path d="M12 12 20 7.5M12 12v9M12 12 4 7.5" />
    </svg>
  )
}

export function IconBag(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <rect x="3.5" y="7.5" width="17" height="12.5" rx="2" />
      <path d="M9 7.5V5.5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5.5v2M3.5 12.5h17" />
    </svg>
  )
}

export function IconGlasses(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M5 3.5h5l-.4 5a2.1 2.1 0 0 1-4.2 0L5 3.5ZM7.5 10.6V20M5.5 20.5h4" />
      <path d="M14 3.5h5l-.4 5a2.1 2.1 0 0 1-4.2 0L14 3.5ZM16.5 10.6V20M14.5 20.5h4" />
    </svg>
  )
}

export function IconTree(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M12 3 7 9.5h2.5L6 14.5h3L5 19.5h14l-4-5h3l-3.5-5H17L12 3Z" />
      <path d="M12 19.5v2" />
    </svg>
  )
}

export function IconSparkle(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M12 3.5c.6 4.2 2.3 5.9 6.5 6.5-4.2.6-5.9 2.3-6.5 6.5-.6-4.2-2.3-5.9-6.5-6.5 4.2-.6 5.9-2.3 6.5-6.5Z" />
      <path d="M18.5 16v4M16.5 18h4" />
    </svg>
  )
}

export function IconCamera(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M4 8.5h3l1.5-2.5h7L17 8.5h3v11H4z" />
      <circle cx="12" cy="13.5" r="3.2" />
    </svg>
  )
}

export function IconShield(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M12 3.5 5 6.2v5.3c0 4.3 2.9 7.6 7 9 4.1-1.4 7-4.7 7-9V6.2z" />
      <path d="m9 12 2.2 2.2L15.2 10" />
    </svg>
  )
}

export function IconPlus(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(props)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

export const TEMPLATE_ICONS: Record<TemplateKey, IconComponent> = {
  bbq: IconGrill,
  birthday: IconCake,
  house_party: IconHouse,
  dinner_party: IconCutlery,
  bring_a_dish: IconPlate,
  games_night: IconDice,
  kids_party: IconBalloon,
  leaving_do: IconBag,
  hen_stag: IconGlasses,
  christmas_do: IconTree,
  bonfire_night: IconFlame,
  custom: IconPlus,
}

// Bring-list items are free text, so the icon is a best guess from the name;
// anything unrecognised gets the generic plate. A host can pin an icon for an
// item (items.icon), which wins over the guess. The key list, labels and guessing
// logic live in src/lib/item-icons.ts (no JSX, so server code and the picker can
// share them); this module only maps a key to its component.
export const ITEM_ICONS: Record<ItemIconKey, IconComponent> = {
  leaf: IconLeaf,
  burger: IconBurger,
  sausage: IconSausage,
  bread: IconBread,
  plate: IconPlate,
  cake: IconCake,
  glass: IconGlass,
  bottle: IconBottle,
  ice: IconIce,
  flame: IconFlame,
  dice: IconDice,
  gift: IconGift,
  balloon: IconBalloon,
}

export function ItemIcon({
  name,
  icon,
  ...props
}: { name: string; icon?: ItemIconKey | null } & SVGProps<SVGSVGElement>) {
  const Icon = ITEM_ICONS[icon ?? guessItemIcon(name)]
  return <Icon {...props} />
}
