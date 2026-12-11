import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import Svg, { Circle, Path, Rect } from 'react-native-svg'
import {
  guessItemIcon,
  ITEM_ICON_KEYS,
  ITEM_ICON_LABELS,
  type ItemIconKey,
} from '../../src/lib/item-icons'
import { haptic } from './haptics'
import { BottomSheet } from './sheet'
import { Tappable } from './tappable'
import { colors, radius, space } from './theme'

// The bring-list icon set, ported one-for-one from src/components/icons.tsx:
// 24px viewBox, 1.8 stroke, round caps and joins, no fill. `color` replaces
// currentColor.
type IconProps = { size: number; color: string }
type IconFn = (p: IconProps) => React.JSX.Element

function icon(children: (color: string) => ReactNode): IconFn {
  return function NativeIcon({ size, color }) {
    return (
      <Svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {children(color)}
      </Svg>
    )
  }
}

export const ITEM_ICONS: Record<ItemIconKey, IconFn> = {
  leaf: icon(() => (
    <>
      <Path d="M5 19C5 10 10.5 5 20 5c0 9.5-5 15-15 14Z" />
      <Path d="M5 19c3-4.5 6.5-8 11-10.5" />
    </>
  )),
  burger: icon(() => (
    <>
      <Path d="M4.5 10.5a7.5 5.5 0 0 1 15 0Z" />
      <Path d="M4 13.5h16" />
      <Path d="M5 16.5h14v1a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-1Z" />
      <Path d="M9 7.5h.01M12 6.5h.01M15 7.5h.01" strokeWidth={2.4} />
    </>
  )),
  sausage: icon(() => (
    <>
      <Path d="M5 13Q12 5.5 19 13a2.25 2.25 0 0 1 0 4.5Q12 10 5 17.5a2.25 2.25 0 0 1 0-4.5Z" />
      <Path d="M10.2 9.4l-.5 3.4M13.8 9.4l.5 3.4" />
      <Path d="M3.2 15.4l-1.2-.4M20.8 15.4l1.2-.4" />
    </>
  )),
  bread: icon(() => (
    <>
      <Path d="M3.5 14.5a8.5 7 0 0 1 17 0Z" />
      <Path d="M4 14.5v2.5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2.5" />
      <Path d="M9 10.5h.01M12 9h.01M15 10.5h.01" strokeWidth={2.4} />
    </>
  )),
  plate: icon(() => (
    <>
      <Circle cx="12" cy="12" r="5" />
      <Path d="M2.5 3.5v4a1.5 1.5 0 0 0 3 0v-4M4 3.5v17" />
      <Path d="M21.5 20.5v-17c-1.6 1-2.5 2.8-2.5 5v3.5h2.5" />
    </>
  )),
  cake: icon(() => (
    <>
      <Path d="M4 20.5h16M5 20.5v-7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7" />
      <Path d="M5 15.5c1.2 1 2.3 1 3.5 0s2.3-1 3.5 0 2.3 1 3.5 0 2.3-1 3.5 0" />
      <Path d="M12 11.5V8M12 5.5c-.8-.8-.8-1.8 0-2.7.8.9.8 1.9 0 2.7Z" />
    </>
  )),
  glass: icon(() => (
    <>
      <Path d="M9.5 2.5h5l-.5 8.5a2 2 0 0 1-4 0l-.5-8.5Z" />
      <Path d="M12 13v7.5M8.5 21h7" />
      <Path d="M11 5.5h.01M13 7.5h.01M11.5 9.5h.01" strokeWidth={2} />
    </>
  )),
  bottle: icon(() => (
    <>
      <Path d="M10 2.8h4M10.5 2.8v4.4c0 .9-.6 1.5-1.3 2.2A4 4 0 0 0 8 12.3V20a1.5 1.5 0 0 0 1.5 1.5h5A1.5 1.5 0 0 0 16 20v-7.7a4 4 0 0 0-1.2-2.9c-.7-.7-1.3-1.3-1.3-2.2V2.8" />
      <Path d="M8 14h8" />
    </>
  )),
  ice: icon(() => (
    <>
      <Path d="M12 3 20 7.5v9L12 21 4 16.5v-9L12 3Z" />
      <Path d="M12 12 20 7.5M12 12v9M12 12 4 7.5" />
    </>
  )),
  flame: icon(() => (
    <Path d="M12 21.5c-3.6 0-6-2.4-6-5.6 0-3.6 3-5.4 3.6-9 1.8 1.2 2.6 3 2.6 4.6 1-.6 1.6-1.8 1.8-3 2 1.8 4 4.4 4 7.4 0 3.2-2.4 5.6-6 5.6Z" />
  )),
  dice: icon(() => (
    <>
      <Rect x="4" y="4" width="16" height="16" rx="3.5" />
      <Path d="M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01" strokeWidth={2.6} />
    </>
  )),
  gift: icon(() => (
    <>
      <Rect x="3.5" y="8" width="17" height="4.5" rx="1" />
      <Path d="M5 12.5v7.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7.5M12 8v13" />
      <Path d="M12 8C10.5 5 7 4.5 7 6.4 7 8 10 8 12 8Zm0 0c1.5-3 5-3.5 5-1.6C17 8 14 8 12 8Z" />
    </>
  )),
  balloon: icon(() => (
    <>
      <Path d="M12 15.5c-3.3 0-5.5-3-5.5-6.3a5.5 5.5 0 0 1 11 0c0 3.3-2.2 6.3-5.5 6.3Z" />
      <Path d="m11 15.5-.8 1.5h3.6l-.8-1.5M12 17c0 2 2 2 1 4.5" />
    </>
  )),
}

export function ItemIcon({
  name,
  icon: iconKey,
  size = 24,
  color = colors.ink,
}: {
  name: string
  icon: ItemIconKey | null
  size?: number
  color?: string
}) {
  const key = iconKey ?? guessItemIcon(name)
  const Icon = ITEM_ICONS[key]
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={ITEM_ICON_LABELS[key]}>
      <Icon size={size} color={color} />
    </View>
  )
}

export function IconPickerSheet({
  visible,
  value,
  guess,
  onPick,
  onClose,
}: {
  visible: boolean
  value: ItemIconKey | null
  guess: ItemIconKey
  onPick: (k: ItemIconKey) => void
  onClose: () => void
}) {
  const current = value ?? guess
  return (
    <BottomSheet visible={visible} title="Choose an icon" onClose={onClose}>
      <View style={styles.grid}>
        {ITEM_ICON_KEYS.map((k) => {
          const Icon = ITEM_ICONS[k]
          const selected = k === current
          return (
            <Tappable
              key={k}
              feedback="scale"
              accessibilityRole="button"
              accessibilityLabel={ITEM_ICON_LABELS[k]}
              accessibilityState={{ selected }}
              onPress={() => {
                haptic.selection()
                onPick(k)
                onClose()
              }}
              style={[styles.cell, selected && styles.cellSelected]}
            >
              <Icon size={28} color={colors.ink} />
            </Tappable>
          )
        })}
      </View>
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingTop: space.sm },
  cell: {
    width: '23%',
    aspectRatio: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
  },
  cellSelected: { borderColor: colors.ink, borderWidth: 2, backgroundColor: colors.accentTint },
})
