import { useEffect, useState } from 'react'
import { Keyboard, Platform } from 'react-native'

// The open keyboard's height, or 0. iOS says before it moves, so whatever rides
// on it rises with the keyboard; Android only says once it is up.
export function useKeyboardHeight() {
  const [height, setHeight] = useState(0)
  useEffect(() => {
    const ios = Platform.OS === 'ios'
    const shown = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setHeight(e.endCoordinates.height))
    const hidden = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setHeight(0))
    return () => {
      shown.remove()
      hidden.remove()
    }
  }, [])
  return height
}
