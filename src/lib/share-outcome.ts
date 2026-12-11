// Pure, client-safe helpers for the copy and share buttons (no runtime imports).
// The share and copy funnel events (link_shared, recap_shared) are logged only when
// the action really happened, so these decide what counts.

// What a rejected navigator.share() means. AbortError is the person closing the
// sheet: the browser did its job, so the caller must not fall back to copying.
// Anything else (NotAllowedError when the tap's activation was spent, a DataError,
// a TypeError for unsupported data) means no sheet was shown: fall back.
export type ShareOutcome = 'cancelled' | 'failed'

export function shareOutcome(err: unknown): ShareOutcome {
  const name = typeof err === 'object' && err !== null && 'name' in err ? (err as { name: unknown }).name : null
  return name === 'AbortError' ? 'cancelled' : 'failed'
}

export const COPY_DONE = 'Link copied'
export const COPY_FAILED = 'Couldn’t copy — select the link and copy it'

// The text of a copy button's always-mounted status region: empty while idle.
export function copyStatusText(state: { copied: boolean; failed: boolean }, failText: string = COPY_FAILED): string {
  if (state.copied) return COPY_DONE
  if (state.failed) return failText
  return ''
}
