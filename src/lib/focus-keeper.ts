// Where keyboard focus goes after a control that held it is swapped out or
// removed (a claim turning "I'll bring this" into "Change", a song's remove
// button taking its row with it). Without a move, focus drops to <body> and a
// keyboard or screen-reader user is thrown back to the top of the page.
//
// Pure and client-safe (no imports): use-focus-keeper.ts asks it what to do
// after every render while a move is pending, and the tests pin the rules.

export type FocusStep = 'wait' | 'clear' | 'focus'

export type TargetState = 'missing' | 'disabled' | 'ready'

export function focusStep({
  originConnected,
  focusElsewhere,
  target,
}: {
  // The control the guest used is still in the page.
  originConnected: boolean
  // Focus sits on something other than the origin or <body>: the guest has
  // already moved on (or focus already landed), so never pull it back.
  focusElsewhere: boolean
  // What the move would land on right now.
  target: TargetState
}): FocusStep {
  if (focusElsewhere) return 'clear'
  // Still there: nothing has been lost yet. Not "focused" — Safari doesn't
  // focus a clicked button, so a mouse user's origin may never hold focus.
  if (originConnected) return 'wait'
  // Briefly disabled (its own save still pending): focusing it would fail, so
  // wait for the render that enables it.
  if (target === 'disabled') return 'wait'
  if (target === 'missing') return 'clear'
  return 'focus'
}

/**
 * A target's state from what decides whether `.focus()` can work: in the page,
 * and not disabled (`blocked` covers an inert or hidden ancestor, which the hook
 * reads from the DOM). `aria-disabled` is NOT disabled — it keeps focus.
 */
export function targetState(
  el: { disabled?: boolean; isConnected: boolean } | null,
  blocked = false,
): TargetState {
  if (!el || !el.isConnected) return 'missing'
  if (el.disabled || blocked) return 'disabled'
  return 'ready'
}
