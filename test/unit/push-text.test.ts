import { describe, it, expect } from 'vitest'
import { pushText, type PushKind } from '@/lib/push'

describe('pushText', () => {
  const bodies: Record<PushKind, string> = {
    rsvp_yes: 'Sam is coming',
    rsvp_maybe: 'Sam might come',
    rsvp_no: "Sam can't make it",
    claim: 'Sam is bringing something',
    claim_updated: "Sam changed what they're bringing",
    song: 'Sam added a song',
    photo: 'Sam added a photo',
    date_vote: 'Sam voted on the date',
  }

  it('says one plain sentence per kind, titled with the party', () => {
    for (const [kind, body] of Object.entries(bodies) as [PushKind, string][]) {
      expect(pushText(kind, 'Sam', "Sophie's 30th")).toEqual({ title: "Sophie's 30th", body })
    }
  })

  it('cuts a long title to 60 and a long name to 40 characters', () => {
    const t = pushText('song', 'n'.repeat(50), 't'.repeat(70))
    expect(t.title).toBe('t'.repeat(59) + '…')
    expect(t.body).toBe('n'.repeat(39) + '… added a song')
  })

  it('calls a nameless guest "A guest"', () => {
    expect(pushText('photo', '   ', 'Party').body).toBe('A guest added a photo')
  })
})
