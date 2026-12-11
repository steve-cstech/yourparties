// WAI-ARIA tabs pattern: arrows move between tabs (wrapping), Home/End jump to
// the ends. A vertical tablist (the host rail) also takes Up/Down; horizontal ones
// leave those keys alone so they still scroll the page. Returns the tab index to
// move to, or -1 when the key isn't a tab key.
export function tabIndexForKey(key: string, current: number, count: number, vertical = false): number {
  if (key === 'ArrowRight' || (vertical && key === 'ArrowDown')) return (current + 1) % count
  if (key === 'ArrowLeft' || (vertical && key === 'ArrowUp')) return (current - 1 + count) % count
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return -1
}
