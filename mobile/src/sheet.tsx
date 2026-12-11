import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Modal, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler'
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { project, rubberband } from '../../src/lib/motion'
import { useKeyboardHeight } from './keyboard'
import { colors, radius, space, type } from './theme'

// A bottom sheet that moves like the web's icon sheet (IconPicker.tsx), on the
// shared motion maths (src/lib/motion.ts):
// - the backdrop FADES while the sheet slides (a whole-Modal slide used to carry
//   the backdrop up with it);
// - a critically damped spring (response 0.35s, no bounce) that always starts
//   from where the sheet is, so closing mid-open reverses smoothly;
// - the grabber and title row are a handle: the sheet follows the finger 1:1,
//   resists past fully open, and on release the gesture's velocity is projected
//   forward — a flick closes it, a slow drag that stops short springs back,
//   carrying the finger's speed either way;
// - under Reduce Motion it fades in and out instead of sliding (a drag still
//   tracks the finger).
// - an open keyboard lifts the sheet clear of it, and the sheet never grows taller
//   than the room left above it, so a search field and its results stay in view (a
//   ScrollView inside should take `flexShrink: 1` to give way). Android's Modal
//   window is not resized for the keyboard either (seen on a Galaxy S25, 1.0.1
//   build 11), so both platforms lift. Android reports the keyboard's height
//   without the navigation bar below it, and the sheet is drawn behind that bar,
//   so there the bar's height (the bottom inset) is added (build 12 sat exactly
//   that much short: 342dp keyboard, 294dp lift, 48dp bar).
// `onClosed` runs once the sheet has fully gone (an Alert opened before that may
// not appear on iOS).
const SPRING = { dampingRatio: 1, duration: 350 }
const FADE = { duration: 200 }
// If the close animation's callback never arrives, unmount anyway.
const EXIT_FALLBACK_MS = 600

export function BottomSheet({
  visible,
  title,
  onClose,
  onClosed,
  children,
  testID,
}: {
  visible: boolean
  title: string
  onClose: () => void
  onClosed?: () => void
  children: ReactNode
  testID?: string
}) {
  const insets = useSafeAreaInsets()
  const reduceMotion = useReducedMotion()
  const { height: windowHeight } = useWindowDimensions()
  const keyboard = useKeyboardHeight()
  const lift = keyboard > 0 ? keyboard + (Platform.OS === 'android' ? insets.bottom : 0) : 0
  const [mounted, setMounted] = useState(visible)
  const height = useSharedValue(0)
  // The sheet's offset below fully open, in points; far off screen until measured.
  const y = useSharedValue(10_000)
  // Reduce Motion's fade (1 = shown).
  const shown = useSharedValue(reduceMotion ? 0 : 1)
  const [measured, setMeasured] = useState(false)
  // A velocity handed from a drag release to the closing spring.
  const exitVelocity = useRef(0)
  const closedRef = useRef(onClosed)
  closedRef.current = onClosed

  useEffect(() => {
    if (visible) setMounted(true)
  }, [visible])

  // Set while a close is under way, so its end (the spring's callback, or the
  // fallback timer, whichever is first) unmounts and calls onClosed exactly once.
  const closing = useRef(false)
  const finish = () => {
    if (!closing.current) return
    closing.current = false
    setMounted(false)
    setMeasured(false)
    closedRef.current?.()
  }

  useEffect(() => {
    if (!mounted) return
    closing.current = !visible
    // Closed before it was ever laid out: nothing to animate, but the Modal must
    // still go, or its transparent layer would swallow every tap.
    if (!visible && !measured) return finish()
    if (!measured) return
    if (visible) {
      if (reduceMotion) {
        y.value = 0
        shown.value = withTiming(1, FADE)
      } else {
        shown.value = 1
        y.value = withSpring(0, SPRING)
      }
      return
    }
    const v = exitVelocity.current
    exitVelocity.current = 0
    const done = (finished?: boolean) => {
      'worklet'
      if (finished) runOnJS(finish)()
    }
    if (reduceMotion) shown.value = withTiming(0, FADE, done)
    else y.value = withSpring(height.value, { ...SPRING, velocity: v }, done)
    const fallback = setTimeout(finish, EXIT_FALLBACK_MS)
    return () => clearTimeout(fallback)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, mounted, measured, reduceMotion])

  // Dragging the handle.
  const drag = useRef({ from: 0, active: false })
  const pan = usePanGesture({
    runOnJS: true,
    activeOffsetY: [-10, 10],
    onBegin: () => {
      cancelAnimation(y) // a grab mid-animation takes the sheet from where it is
      drag.current = { from: y.value, active: false }
    },
    onActivate: () => {
      drag.current.active = true
    },
    onUpdate: (e) => {
      const raw = drag.current.from + e.translationY
      // Downwards it follows the finger; upwards, past fully open, it resists.
      y.value = raw >= 0 ? raw : rubberband(raw, height.value)
    },
    onDeactivate: (e) => {
      const resting = y.value + project(e.velocityY)
      if (resting > height.value / 2) {
        exitVelocity.current = e.velocityY
        onClose()
      } else {
        y.value = withSpring(0, { ...SPRING, velocity: e.velocityY })
      }
    },
    onFinalize: () => {
      // A touch that stopped the sheet mid-open without dragging: let it finish opening.
      if (!drag.current.active && visible && y.value !== 0) y.value = withSpring(0, SPRING)
    },
  })

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }], opacity: shown.value }))
  const backdropStyle = useAnimatedStyle(() => {
    const h = height.value || 1
    return { opacity: Math.min(1, Math.max(0, 1 - y.value / h)) * shown.value }
  })

  return (
    <Modal visible={mounted} transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <Animated.View style={[StyleSheet.absoluteFill, s.backdrop, backdropStyle]}>
          <Pressable style={{ flex: 1 }} accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} />
        </Animated.View>
        <Animated.View
          testID={testID}
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          onLayout={(e) => {
            height.value = e.nativeEvent.layout.height
            if (!measured) {
              y.value = e.nativeEvent.layout.height
              setMeasured(true)
            }
          }}
          style={[
            s.sheet,
            {
              bottom: lift,
              // The keyboard already covers the home indicator.
              paddingBottom: space.lg + (lift > 0 ? 0 : insets.bottom),
              maxHeight: windowHeight - lift - insets.top - space.lg,
            },
            sheetStyle,
          ]}
        >
          <GestureDetector gesture={pan}>
            <View style={s.handle}>
              <View style={s.grabber} accessibilityElementsHidden importantForAccessibility="no" />
              <Text accessibilityRole="header" style={s.title}>
                {title}
              </Text>
            </View>
          </GestureDetector>
          {children}
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  )
}

const s = StyleSheet.create({
  backdrop: { backgroundColor: 'rgba(31,18,12,0.4)' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: space.lg,
    gap: space.xs,
  },
  // The handle reaches the sheet's top edge, so a grab anywhere up there works.
  handle: { paddingTop: space.sm, paddingBottom: space.xs },
  grabber: { alignSelf: 'center', width: 36, height: 5, borderRadius: 3, backgroundColor: colors.line, marginBottom: space.sm },
  title: { color: colors.ink, fontSize: type.heading, fontWeight: '600' },
})
