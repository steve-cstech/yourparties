'use client'

import { useEffect, useState } from 'react'

// Must match the CSS breakpoint where the guest grid and the icon picker switch
// to their mobile layouts.
export const MOBILE_QUERY = '(max-width: 899px)'

// Initialised false so the server render and the first client render agree;
// the real value lands in the effect.
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const update = () => setMatches(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [query])
  return matches
}
