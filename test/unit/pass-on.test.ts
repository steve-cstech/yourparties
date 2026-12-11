import { describe, it, expect } from 'vitest'
import { passOnHonoured, pickupTextFriendly, remixDefaults } from '@/lib/parties'
import { RECAP_GRACE_HOURS, isPartyOver, partyOverAt } from '@/lib/datetime'
import { createPartyInput, appCreatePartyInput, apiCreatePartyInput } from '@/lib/validation'

const NOW = new Date('2026-11-22T12:00:00Z')
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600e3).toISOString()
const OVER = hoursAgo(RECAP_GRACE_HOURS + 1)
const PASSED = hoursAgo(1)

const origin = (over: Partial<{ starts_at: string | null; pass_on_at: string | null }> = {}) => ({
  starts_at: OVER,
  pass_on_at: PASSED,
  ...over,
})
const GUEST = { fromDemo: false, originHost: false, heldGuestRsvp: true, now: NOW }

describe('passOnHonoured', () => {
  it('is true for a guest picking up a party that is over and passed on', () => {
    expect(passOnHonoured(origin(), GUEST)).toBe(true)
  })

  it('needs the host to have passed it on', () => {
    expect(passOnHonoured(origin({ pass_on_at: null }), GUEST)).toBe(false)
  })

  it('needs the party to be over, by the recap rule', () => {
    expect(passOnHonoured(origin({ starts_at: hoursAgo(RECAP_GRACE_HOURS - 1) }), GUEST)).toBe(false)
    expect(passOnHonoured(origin({ starts_at: null }), GUEST)).toBe(false)
  })

  it('is never honoured for the demo party', () => {
    expect(passOnHonoured(origin(), { ...GUEST, fromDemo: true })).toBe(false)
  })

  it("is never honoured for the origin's own host", () => {
    expect(passOnHonoured(origin(), { ...GUEST, originHost: true })).toBe(false)
  })

  it("needs the creator to have replied to the old party as its guest", () => {
    // A stranger holding only the public link has no RSVP from their guest cookie.
    expect(passOnHonoured(origin(), { ...GUEST, heldGuestRsvp: false })).toBe(false)
  })
})

describe('pickupTextFriendly', () => {
  it('needs both the title and the host name to pass the guest-text filter', () => {
    expect(pickupTextFriendly('Lily’s 8th', 'Sam')).toBe(true)
    expect(pickupTextFriendly('Lily’s 8th', null)).toBe(true)
    expect(pickupTextFriendly('Porn night', 'Sam')).toBe(false)
    expect(pickupTextFriendly('Lily’s 8th', 'Dildo')).toBe(false)
  })
})

describe('partyOverAt', () => {
  it('is the moment isPartyOver turns true, and null for an undated party', () => {
    const at = partyOverAt(OVER)!
    expect(isPartyOver(OVER, new Date(at.getTime()))).toBe(false)
    expect(isPartyOver(OVER, new Date(at.getTime() + 1))).toBe(true)
    expect(partyOverAt(null)).toBeNull()
    expect(partyOverAt('not a date')).toBeNull()
  })
})

describe('remixDefaults', () => {
  const source = {
    title: 'Lily’s 7th',
    template_key: 'birthday' as const,
    location_text: '12 Acacia Avenue',
    host_name: 'Jo',
    vibe: 'Fancy dress',
    headcount_est: 20,
  }

  it('gives a stranger the kind only: not the title, place, vibe or headcount', () => {
    const d = remixDefaults(source, { originHost: false, passOn: false })
    expect(d).toEqual({ vibe: null, headcount_est: null, template_key: 'birthday' })
  })

  it('gives the same party (own host, pass-on pickup) its vibe and headcount back', () => {
    for (const opts of [{ originHost: true, passOn: false }, { originHost: false, passOn: true }]) {
      expect(remixDefaults(source, opts)).toMatchObject({ vibe: 'Fancy dress', headcount_est: 20 })
    }
  })

  it('gives a pass-on pickup the title and kind, never the place', () => {
    const d = remixDefaults(source, { originHost: false, passOn: true })
    expect(d.title).toBe('Lily’s 7th')
    expect(d.template_key).toBe('birthday')
    expect(d).not.toHaveProperty('location_text')
    // The pickup's host is someone else: they type their own name.
    expect(d).not.toHaveProperty('host_name')
  })

  it("gives the origin's own host the title and the place back", () => {
    const d = remixDefaults(source, { originHost: true, passOn: false })
    expect(d).toMatchObject({ title: 'Lily’s 7th', location_text: '12 Acacia Avenue', template_key: 'birthday', host_name: 'Jo' })
  })
})

describe('createPartyInput: pass-on fields', () => {
  const BASE = { title: 'Next one', template_key: 'bbq' }

  it('accepts via=pass_on, a host name and the show-on-previous tick', () => {
    const r = createPartyInput.safeParse({ ...BASE, via: 'pass_on', host_name: 'Sam', show_on_previous: 'on' })
    expect(r.success).toBe(true)
    expect(r.data).toMatchObject({ via: 'pass_on', host_name: 'Sam', show_on_previous: true })
  })

  it('reads an absent tick as off', () => {
    expect(createPartyInput.parse(BASE).show_on_previous).toBe(false)
    expect(createPartyInput.parse({ ...BASE, show_on_previous: 'false' }).show_on_previous).toBe(false)
  })

  it('holds the host name to 60 storable characters', () => {
    expect(createPartyInput.safeParse({ ...BASE, host_name: 'x'.repeat(61) }).success).toBe(false)
    expect(createPartyInput.safeParse({ ...BASE, host_name: 'a\u0000b' }).success).toBe(false)
  })

  it('stays out of the app schema and the assistant channel', () => {
    expect(Object.keys(appCreatePartyInput.shape)).not.toEqual(expect.arrayContaining(['via']))
    expect(appCreatePartyInput.shape).not.toHaveProperty('show_on_previous')
    expect(appCreatePartyInput.shape).not.toHaveProperty('host_name')
    expect(apiCreatePartyInput.safeParse({ ...BASE, via: 'pass_on' }).success).toBe(false)
    expect(apiCreatePartyInput.safeParse({ ...BASE, show_on_previous: true }).success).toBe(false)
  })
})
