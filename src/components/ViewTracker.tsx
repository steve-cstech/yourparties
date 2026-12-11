'use client'

import { useEffect } from 'react'
import { recordView } from '@/actions/track'

// Fires guest_viewed from a REAL client effect (never SSR / unfurl bots).
// Once per browser session per party, so StrictMode double-mounts and poller
// refreshes don't inflate the denominator.
export function ViewTracker({ slug }: { slug: string }) {
  useEffect(() => {
    const key = `yp_viewed_${slug}`
    try {
      if (sessionStorage.getItem(key)) return
      sessionStorage.setItem(key, '1')
    } catch {
      /* private mode etc. — fall through and record once */
    }
    void recordView(slug)
  }, [slug])
  return null
}
