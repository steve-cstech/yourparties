// Test stand-ins for the native halves of the animation and gesture libraries.
// Reanimated's own resolver (package.json `jest.resolver`) picks its web build.
// Gesture Handler is replaced outright: tests can't perform a drag anyway (the
// drag maths is motion.ts, unit-tested at the root), so a detector just renders
// its children and a gesture is its config.
jest.mock('react-native-gesture-handler', () => {
  const { View } = require('react-native')
  return {
    GestureHandlerRootView: View,
    GestureDetector: ({ children }) => children,
    usePanGesture: (config) => ({ config }),
  }
})
