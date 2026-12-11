import { requireOptionalNativeModule } from 'expo'

// Haptics, used sparingly (docs/plans/2026-11-08-expo-design-review.md):
//   selection — a tab or filter change, an icon pick, a switch
//   success   — a save or a post
//   warning   — a destructive confirmation opening
//   light     — Undo
// A build made before expo-haptics was added has no native module, and importing
// the library there would throw, so it's loaded only when the module exists and
// every call is otherwise a no-op. A haptic never throws or blocks.
type HapticsModule = typeof import('expo-haptics')
let loaded: HapticsModule | null | undefined
function load(): HapticsModule | null {
  if (loaded === undefined) {
    loaded = requireOptionalNativeModule('ExpoHaptics') ? (require('expo-haptics') as HapticsModule) : null
  }
  return loaded
}
function fire(play: (h: HapticsModule) => Promise<void>) {
  const h = load()
  if (h) play(h).catch(() => {})
}

export const haptic = {
  selection: () => fire((h) => h.selectionAsync()),
  success: () => fire((h) => h.notificationAsync(h.NotificationFeedbackType.Success)),
  warning: () => fire((h) => h.notificationAsync(h.NotificationFeedbackType.Warning)),
  light: () => fire((h) => h.impactAsync(h.ImpactFeedbackStyle.Light)),
}
