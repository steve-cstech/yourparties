'use client'

import { useEffect } from 'react'
import { STASH_KEY } from '@/lib/create-form-stash'

// Renders nothing. A party was created, so the create form's one-trip copy of what
// was typed (create-form-stash.ts) has done its job and goes at once.
export function ClearCreateStash() {
  useEffect(() => {
    try {
      window.sessionStorage.removeItem(STASH_KEY)
    } catch {
      // Storage blocked: there is nothing to clear.
    }
  }, [])
  return null
}
