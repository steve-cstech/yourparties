import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react'
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Keyboard,
  Platform,
  ScrollView,
  type RefreshControlProps,
  type ScrollViewInstance,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type AccessibilityRole,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import { colors, radius, space, type } from './theme'
import { slopFor, Tappable } from './tappable'
import { haptic } from './haptics'
import { BottomSheet } from './sheet'
import { clockTime } from './dates'

// The two text styles every screen uses: secondary notes and running copy.
export const mutedText = { color: colors.muted, fontSize: type.small } as const
export const bodyText = { color: colors.ink, fontSize: type.body } as const

// A link that opened the app cold (a host link, an emailed sign-in) leaves nothing
// behind the screen, and router.back() then does nothing: Back looks dead. Go home.
function goBack() {
  if (router.canGoBack()) router.back()
  else goHome()
}

// "Return to My parties". The root layout anchors on My parties, so a cold-opened
// route already has one underneath; replace('/') would leave a second one there and
// Back would show it again. dismissTo pops to the one that is there (or replaces when
// there is none).
export function goHome() {
  router.dismissTo('/')
}

export function Screen({
  children,
  scroll,
  title,
  back,
  sticky,
  refreshControl,
  scrollRef,
}: {
  children: ReactNode
  scroll?: boolean
  title?: string
  back?: boolean
  // Scrolling screens only: pinned to the top once the title has scrolled away
  // (the dashboard's tabs), and a pull-to-refresh control.
  sticky?: ReactNode
  refreshControl?: ReactElement<RefreshControlProps>
  scrollRef?: Ref<ScrollViewInstance>
}) {
  const insets = useSafeAreaInsets()
  const keyboardRoom = useKeyboardRoom(!!scroll, insets.bottom)
  const roomRef = keyboardRoom.ref
  // The caller's ref (the dashboard scrolls to the top on a tab change) and ours.
  const setScrollRef = useCallback(
    (node: ScrollViewInstance | null) => {
      roomRef.current = node
      if (typeof scrollRef === 'function') scrollRef(node)
      else if (scrollRef) scrollRef.current = node
    },
    [scrollRef, roomRef],
  )
  const header =
    title || back ? (
      <View style={s.header}>
        {back ? (
          <Tappable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={goBack}
            hitSlop={slopFor(60, 20)}
            style={{ alignSelf: 'flex-start' }}
          >
            <Text style={s.back}>‹ Back</Text>
          </Tappable>
        ) : null}
        {title ? (
          <Text accessibilityRole="header" style={s.title}>
            {title}
          </Text>
        ) : null}
      </View>
    ) : null
  const pad = {
    paddingTop: insets.top + space.lg,
    paddingBottom: insets.bottom + space.lg,
    paddingLeft: insets.left + space.lg,
    paddingRight: insets.right + space.lg,
  }
  if (scroll) {
    const list = (
      <ScrollView
        ref={setScrollRef}
        testID="screen-scroll"
        style={s.screen}
        // With a pinned bar, the top inset moves out of the scroll view (below): a stuck
        // header pins to the scroll view's own top edge, which would otherwise be behind
        // the status bar / Dynamic Island. Unscrolled, the content starts at the same
        // place either way (inset + space.lg).
        contentContainerStyle={[
          pad,
          sticky ? { paddingTop: space.lg } : null,
          { gap: space.lg, paddingBottom: pad.paddingBottom + keyboardRoom.bottom },
        ]}
        keyboardShouldPersistTaps="handled"
        // The keyboard must never cover the field being typed in, and a drag puts it
        // away. iOS insets the scroll view natively; useKeyboardRoom does the rest.
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        stickyHeaderIndices={sticky ? [header ? 1 : 0] : undefined}
        refreshControl={refreshControl}
      >
        {header}
        {sticky ? (
          // Full-bleed (out over the side gutters), so rows scrolling under the bar
          // don't show beside it either.
          <View
            testID="screen-sticky"
            style={[
              s.sticky,
              {
                marginLeft: -pad.paddingLeft,
                marginRight: -pad.paddingRight,
                paddingLeft: pad.paddingLeft,
                paddingRight: pad.paddingRight,
              },
            ]}
          >
            {sticky}
          </View>
        ) : null}
        {children}
      </ScrollView>
    )
    if (!sticky) return list
    // An opaque band the height of the status bar: content scrolls under it, out of
    // sight, and the pinned bar stops just below it.
    return (
      <View testID="screen-sticky-frame" style={[s.screen, { paddingTop: insets.top }]}>
        {list}
      </View>
    )
  }
  return (
    <View style={[s.screen, pad, { gap: space.lg }]}>
      {header}
      {children}
    </View>
  )
}

// Keeps the focused field above the keyboard in a scrolling Screen. iOS's
// automaticallyAdjustKeyboardInsets only brings the caret into view, so a multiline
// box (the dashboard's "Post an update") stays almost hidden; and Android draws
// edge-to-edge, so adjustResize no longer shrinks the window and nothing moved at
// all. Once the keyboard is up, this scrolls the whole field clear of it, and on
// Android first pads the content by the keyboard's height so there is room to.
// Only the Screen whose scroll view holds the focused field acts: the stack keeps
// the screens underneath mounted, and they must neither pad nor scroll.
// (A field focused while the keyboard is already up isn't handled: there is no
// global focus event to hang it on.)
export function useKeyboardRoom(enabled: boolean, bottomInset: number) {
  const ref = useRef<ScrollViewInstance | null>(null)
  const inset = useRef(bottomInset)
  inset.current = bottomInset
  const [bottom, setBottom] = useState(0)
  useEffect(() => {
    if (!enabled) return
    const shown = Keyboard.addListener('keyboardDidShow', (e) => {
      const list = ref.current
      const content = list?.getInnerViewRef()
      const input = TextInput.State.currentlyFocusedInput()
      if (!list || !content || !input) return
      const keyboardTop = e.endCoordinates.screenY
      // Fails for a field outside this scroll view; succeeds with the field's place
      // in the content, whatever the scroll offset.
      input.measureLayout(
        content,
        (_x, top, _w, height) => {
          // The IME's height already covers the navigation bar, as does the inset.
          if (Platform.OS === 'android') setBottom(Math.max(0, e.endCoordinates.height - inset.current))
          // A frame later, so Android's padding is laid out before scrolling into it.
          requestAnimationFrame(() => {
            input.measureInWindow((_fx, fieldTop, _fw, fieldHeight) => {
              if (fieldTop + fieldHeight + space.lg <= keyboardTop) return
              list.getNativeScrollRef()?.measureInWindow((_lx, listTop) => {
                list.scrollTo({ y: top + height + space.lg - (keyboardTop - listTop), animated: true })
              })
            })
          })
        },
        () => {},
      )
    })
    const hidden = Keyboard.addListener('keyboardDidHide', () => setBottom(0))
    return () => {
      shown.remove()
      hidden.remove()
    }
  }, [enabled])
  return { ref, bottom }
}

// A Card's inner padding: what a full-width child (the iOS date picker) may bleed into.
export const CARD_PADDING = space.lg

export function Card({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <View style={s.card}>
      {title ? (
        <Text accessibilityRole="header" style={s.cardTitle}>
          {title}
        </Text>
      ) : null}
      {children}
    </View>
  )
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  disabled,
  busy,
  accessibilityLabel = title,
}: {
  title: string
  onPress: () => void
  variant?: 'primary' | 'secondary' | 'danger'
  disabled?: boolean
  busy?: boolean
  /** When the visible title needs context, e.g. "Pick this date" → "Pick Sat 5 Dec, 7pm". */
  accessibilityLabel?: string
}) {
  const off = !!(disabled || busy)
  const bg = variant === 'primary' ? colors.accentMid : variant === 'danger' ? colors.pop : colors.card
  const fg = variant === 'primary' ? colors.accentOn : variant === 'danger' ? '#fff' : colors.ink
  return (
    <Tappable
      feedback="scale"
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={[s.button, { backgroundColor: bg }, variant === 'secondary' && { borderWidth: 1, borderColor: colors.line }]}
    >
      {busy ? (
        <ActivityIndicator color={fg} />
      ) : (
        <Text style={[s.buttonText, { color: fg }]}>{title}</Text>
      )}
    </Tappable>
  )
}

// An underlined text action: small for a row's actions, body-sized on its own.
export function TextLink({
  label,
  onPress,
  danger,
  disabled,
  size = 'small',
  role = 'button',
  accessibilityLabel = label,
}: {
  label: string
  /** When the visible label needs context, e.g. "Remove" → "Remove Ice". */
  accessibilityLabel?: string
  onPress: () => void
  danger?: boolean
  disabled?: boolean
  size?: 'small' | 'body'
  role?: 'button' | 'link'
}) {
  return (
    <Tappable
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      // The text is about 20pt tall: the slop makes the target 44.
      hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
    >
      <Text style={[s.textLink, { color: danger ? colors.pop : colors.ink, fontSize: type[size] }]}>{label}</Text>
    </Tappable>
  )
}

// A selectable pill: filters, the template picker, the dashboard's tabs.
export function Chip({
  label,
  selected,
  onPress,
  role = 'button',
  style,
}: {
  label: string
  selected: boolean
  onPress: () => void
  role?: AccessibilityRole
  style?: StyleProp<ViewStyle>
}) {
  return (
    <Tappable
      feedback="scale"
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={() => {
        if (!selected) haptic.selection()
        onPress()
      }}
      style={[s.chip, selected && s.chipOn, style]}
    >
      <Text style={[s.chipText, selected && { fontWeight: '700' }]}>{label}</Text>
    </Tappable>
  )
}

// The dashboard's tabs: one rounded track, the chosen segment raised on it, as an
// iOS segmented control. Labels may wrap to two lines at large text sizes rather
// than clip.
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly T[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <View accessibilityRole="tablist" style={s.segTrack}>
      {options.map((o) => {
        const on = o === value
        return (
          <Tappable
            key={o}
            feedback="opacity"
            accessibilityRole="tab"
            accessibilityLabel={o}
            accessibilityState={{ selected: on }}
            onPress={() => {
              if (on) return
              haptic.selection()
              onChange(o)
            }}
            style={[s.seg, on && s.segOn]}
          >
            {/* One line, shrunk to fit: on two lines a quarter-width tab broke its
                name mid-word at large text sizes ("Bring-li / st"). minimumFontScale
                is iOS-only; on Android the 1.6 cap is what bounds the shrink (every
                text size past 1.6 draws as at 1.6, checked on an Android emulator at
                2.0 on 2026-11-26). The screen reader reads the full name. */}
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
              maxFontSizeMultiplier={1.6}
              style={[s.segText, on && { fontWeight: '700' }]}
            >
              {o}
            </Text>
          </Tappable>
        )
      })}
    </View>
  )
}

export function Field({ label, style, ...rest }: { label: string } & TextInputProps) {
  return (
    <View style={{ gap: space.xs }}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        {...rest}
        style={[s.input, style]}
      />
    </View>
  )
}

export function Toggle({
  label,
  value,
  onValueChange,
  disabled,
}: {
  label: string
  value: boolean
  onValueChange: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <View style={s.toggle}>
      <Text style={[s.label, { flex: 1 }]}>{label}</Text>
      <Switch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={(v) => {
          haptic.selection()
          onValueChange(v)
        }}
        trackColor={{ true: colors.accentMid, false: colors.line }}
      />
    </View>
  )
}

export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <Text accessibilityRole="alert" style={s.error}>
      {children}
    </Text>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <Text style={s.empty}>{children}</Text>
}

// A "Copied!"-style flash: `flash(v)` shows v for `ms`, then null again. Cleared on unmount.
export function useFlash<T>(ms = 2000) {
  const [value, setValue] = useState<T | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const flash = useCallback(
    (v: T) => {
      setValue(v)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setValue(null), ms)
    },
    [ms],
  )
  return [value, flash] as const
}

// A list of choices, with Cancel. Use it instead of Alert for anything over three
// buttons: Android's Alert shows only the first three (and then can't be
// dismissed), which would drop options and Cancel.
//
// On iOS it is the system action sheet (ActionSheetIOS): destructive options in
// red, Cancel set apart, and its callback runs after the sheet has gone, so an
// Alert opened from a choice (a confirmation) always appears. On Android it is
// our BottomSheet, and a choice runs at once (Android has no such problem).
export interface SheetOption {
  text: string
  destructive?: boolean
  onPress: () => void
}
export interface Sheet {
  title: string
  message?: string
  options: SheetOption[]
}
export function OptionsSheet({ sheet, onClose }: { sheet: Sheet | null; onClose: () => void }) {
  const ios = Platform.OS === 'ios'
  // The Android sheet keeps showing its options while it slides away.
  const [last, setLast] = useState<Sheet | null>(sheet)
  useEffect(() => {
    if (sheet) setLast(sheet)
  }, [sheet])
  useEffect(() => {
    if (!ios || !sheet) return
    const labels = [...sheet.options.map((o) => o.text), 'Cancel']
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: sheet.title,
        message: sheet.message,
        options: labels,
        cancelButtonIndex: labels.length - 1,
        destructiveButtonIndex: sheet.options.flatMap((o, i) => (o.destructive ? [i] : [])),
      },
      (index) => {
        onClose()
        sheet.options[index]?.onPress()
      },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ios, sheet])
  if (ios || !last) return null
  return (
    <BottomSheet visible={sheet !== null} title={last.title} onClose={onClose} testID="options-sheet">
      {last.message ? <Text style={mutedText}>{last.message}</Text> : null}
      {last.options.map((o) => (
        <Tappable
          key={o.text}
          feedback="tint"
          accessibilityRole="button"
          accessibilityLabel={o.text}
          style={s.sheetOption}
          onPress={() => {
            onClose()
            o.onPress()
          }}
        >
          <Text style={[bodyText, { color: o.destructive ? colors.pop : colors.ink }]}>{o.text}</Text>
        </Tappable>
      ))}
      <Tappable feedback="tint" accessibilityRole="button" accessibilityLabel="Cancel" style={s.sheetOption} onPress={onClose}>
        <Text style={[bodyText, { fontWeight: '600' }]}>Cancel</Text>
      </Tappable>
    </BottomSheet>
  )
}

// A yes/no confirmation for something that can't be undone: the warning haptic as
// it opens, then a system Alert with Cancel and the destructive choice.
export function confirmDestructive(title: string, message: string | undefined, confirm: string, onConfirm: () => void) {
  haptic.warning()
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: confirm, style: 'destructive', onPress: onConfirm },
  ])
}

// "Start at 05:00?" before saving a time the host has just picked between midnight
// and 07:00 (isEarly, dates.ts). Resolves true only for the confirming button, which
// goes last; "Change time" or tapping outside (Android) resolves false.
export function confirmEarlyTime(d: Date): Promise<boolean> {
  const time = clockTime(d)
  const h = d.getHours()
  const said = h === 0 ? (d.getMinutes() === 0 ? 'midnight' : `${time}, just after midnight`) : d.getMinutes() === 0 ? `${h} in the morning` : `${time} in the morning`
  const message = `That's ${said}. Parties usually start later.`
  return new Promise((resolve) => {
    Alert.alert(
      `Start at ${time}?`,
      message,
      [
        { text: 'Change time', style: 'cancel', onPress: () => resolve(false) },
        { text: `Yes, ${time}`, onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    )
  })
}

const s = StyleSheet.create({
  sheetOption: { minHeight: 48, justifyContent: 'center', marginHorizontal: -space.lg, paddingHorizontal: space.lg },
  screen: { flex: 1, backgroundColor: colors.bg },
  // Opaque, so rows scrolling under the pinned tabs don't show through.
  sticky: { backgroundColor: colors.bg, paddingVertical: space.xs },
  segTrack: { flexDirection: 'row', backgroundColor: colors.line, borderRadius: radius.md, padding: 3, gap: 3 },
  seg: { flex: 1, minHeight: 40, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2 },
  segOn: {
    backgroundColor: colors.card,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  segText: { fontSize: type.small, color: colors.ink, textAlign: 'center' },
  header: { gap: space.sm },
  back: { fontSize: type.body, color: colors.ink },
  title: { fontSize: type.title, fontWeight: '700', color: colors.ink },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: CARD_PADDING,
    gap: space.md,
  },
  cardTitle: { fontSize: type.heading, fontWeight: '700', color: colors.ink },
  button: {
    minHeight: 48,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: type.body, fontWeight: '600' },
  label: { fontSize: type.label, color: colors.ink },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    paddingHorizontal: space.md,
    fontSize: type.body,
    color: colors.ink,
  },
  textLink: { textDecorationLine: 'underline' },
  chip: {
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  chipOn: { borderColor: colors.ink, backgroundColor: colors.accentTint },
  chipText: { fontSize: type.small, fontWeight: '500', color: colors.ink },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  error: { fontSize: type.small, color: colors.pop },
  empty: { fontSize: type.body, color: colors.muted, textAlign: 'center', padding: space.lg },
})
