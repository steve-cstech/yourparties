import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef } from 'react'
import { AppState } from 'react-native'

// Coming back to the app after a while away (a guest RSVPed while the host was in
// Safari) shows what changed without a pull to refresh. At most once per this gap,
// counted from the screen's first load, so quick app switches don't spam the API.
export const FOREGROUND_REFRESH_MS = 15_000

// Calls `refresh` when the app returns from the background while this screen is the
// focused one (a screen under another in the stack waits for its own focus). Only a
// real trip to the background counts: iOS's brief `inactive` (notification centre,
// the app switcher peek) is not leaving. Pending Undo removals were already sent on
// the way out (feedback.tsx), and their rows stay hidden across a reload.
export function useForegroundRefresh(refresh: () => unknown, minGapMs = FOREGROUND_REFRESH_MS) {
  const latest = useRef(refresh)
  useEffect(() => {
    latest.current = refresh
  }, [refresh])
  const last = useRef<number | null>(null)
  if (last.current === null) last.current = Date.now()

  useFocusEffect(
    useCallback(() => {
      let away = false
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'background') {
          away = true
          return
        }
        if (state !== 'active' || !away) return
        away = false
        const now = Date.now()
        if (now - (last.current ?? 0) < minGapMs) return
        last.current = now
        void latest.current()
      })
      return () => sub.remove()
    }, [minGapMs]),
  )
}
