import { useState, type ReactNode } from 'react'
import { Platform, Pressable, type GestureResponderEvent, type PressableProps, type StyleProp, type ViewStyle } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { colors } from './theme'

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

// How a tappable answers a touch:
//   opacity — text links, small icons: dims
//   scale   — buttons, chips, icon buttons: shrinks to 0.97 and dims slightly
//             (dims only, under Reduce Motion)
//   tint    — wide rows and menu options: the --press background (a ripple on Android)
export type Feedback = 'opacity' | 'scale' | 'tint'

// The press shows the instant the finger lands and eases away on release, the
// web's press states in native form. Every tappable in the app is one of these;
// a disabled one is drawn at 0.6 opacity.
const RELEASE = { duration: 200, easing: Easing.out(Easing.quad) }

export function Tappable({
  feedback = 'opacity',
  style,
  disabled,
  onPressIn,
  onPressOut,
  children,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & {
  feedback?: Feedback
  style?: StyleProp<ViewStyle>
  children?: ReactNode
}) {
  const reduceMotion = useReducedMotion()
  const pressed = useSharedValue(0)
  // The tint is a colour, not an animated value: on and off with the finger.
  const [tinted, setTinted] = useState(false)
  const off = !!disabled
  const shrink = feedback === 'scale' && !reduceMotion
  const animated = useAnimatedStyle(() => {
    const base = off ? 0.6 : 1
    if (feedback === 'tint') return { opacity: base }
    if (shrink) return { opacity: base * (1 - 0.12 * pressed.value), transform: [{ scale: 1 - 0.03 * pressed.value }] }
    return { opacity: base * (1 - (feedback === 'scale' ? 0.25 : 0.4) * pressed.value) }
  })
  const android = Platform.OS === 'android'
  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      android_ripple={android && feedback !== 'opacity' ? { color: colors.press } : undefined}
      onPressIn={(e: GestureResponderEvent) => {
        cancelAnimation(pressed)
        pressed.value = 1
        if (feedback === 'tint') setTinted(true)
        onPressIn?.(e)
      }}
      onPressOut={(e: GestureResponderEvent) => {
        pressed.value = withTiming(0, RELEASE)
        setTinted(false)
        onPressOut?.(e)
      }}
      style={[style, tinted && !android && { backgroundColor: colors.press }, animated]}
    >
      {children}
    </AnimatedPressable>
  )
}

// At least a 44pt target around a control smaller than that (Apple's minimum).
export const slopFor = (width: number, height: number) => {
  const x = Math.max(0, Math.ceil((44 - width) / 2))
  const y = Math.max(0, Math.ceil((44 - height) / 2))
  return { top: y, bottom: y, left: x, right: x }
}
