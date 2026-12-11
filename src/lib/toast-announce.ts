// What a screen reader hears for a toast: its text, plus a hint when it carries
// an action (the removal's Undo), so the listener knows there is something to
// reach — never the action's label itself, which would read as part of the
// sentence ("Item removed Undo"). Pure and client-safe (no imports): Toast.tsx
// and the tests share it.

export function toastAnnouncement(msg: { text: string; action?: { label: string } } | null): string {
  if (!msg) return ''
  const text = msg.text.trim()
  if (!msg.action) return text
  return /[.!?]$/.test(text) ? `${text} Actions available.` : `${text}. Actions available.`
}
