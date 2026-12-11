'use client'

import { copyStatusText } from '@/lib/share-outcome'

// Always mounted next to a copy button, so screen readers announce its changes
// (a live region inserted together with its text, or one inside the button, isn't
// reliably read). Hidden while it says "Link copied" — the button's own label
// swap shows that — and visible when the copy failed, since the reader then needs
// the fallback text.
export function CopyStatus({ copied, failed, failText }: { copied: boolean; failed: boolean; failText?: string }) {
  return (
    <span className={failed ? 'hint copy-status--failed' : 'sr-only'} aria-live="polite">
      {copyStatusText({ copied, failed }, failText)}
    </span>
  )
}
