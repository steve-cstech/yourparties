import { describe, expect, it } from 'vitest'
import { toastAnnouncement } from '@/lib/toast-announce'

describe('toastAnnouncement', () => {
  it('is empty with no message', () => {
    expect(toastAnnouncement(null)).toBe('')
  })

  it('is the text alone for a plain confirmation or error', () => {
    expect(toastAnnouncement({ text: 'Saved ✓' })).toBe('Saved ✓')
    expect(toastAnnouncement({ text: 'That didn’t go through.' })).toBe('That didn’t go through.')
  })

  it('adds a hint when the toast carries an action', () => {
    const msg = { text: 'Item removed', action: { label: 'Undo', onAction: () => {} } }
    expect(toastAnnouncement(msg)).toBe('Item removed. Actions available.')
  })

  it('does not double the full stop', () => {
    expect(toastAnnouncement({ text: 'RSVP removed.', action: { label: 'Undo' } })).toBe(
      'RSVP removed. Actions available.',
    )
  })

  it('never reads the action label as part of the sentence', () => {
    for (const label of ['Undo', 'Restore', 'Put it back']) {
      const said = toastAnnouncement({ text: 'Claim removed', action: { label } })
      expect(said).not.toContain(label)
    }
  })
})
