'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

// One copy-to-clipboard for every copy button. `copy` resolves true only when the
// text really reached the clipboard, so callers log a share only on success.
// `copied` shows for `resetMs`; a repeat click restarts that timer instead of
// letting an older one cut the new confirmation short. `failed` stays until the
// next attempt, so the reader has time to act on the fallback text.
export function useCopy(resetMs = 2000) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])

  const copy = useCallback(
    async (text: string): Promise<boolean> => {
      clear()
      let ok = false
      try {
        await navigator.clipboard.writeText(text)
        ok = true
      } catch {
        /* clipboard blocked or unavailable: the caller shows its fallback */
      }
      setState(ok ? 'copied' : 'failed')
      if (ok) {
        // Clear again: an overlapping earlier copy may have set a timer during the await.
        clear()
        timer.current = setTimeout(() => setState('idle'), resetMs)
      }
      return ok
    },
    [resetMs],
  )

  return { copied: state === 'copied', failed: state === 'failed', copy }
}
