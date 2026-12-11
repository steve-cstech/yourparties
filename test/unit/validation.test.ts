import { describe, it, expect } from 'vitest'
import {
  validatePaymentUrl,
  createPartyInput,
  claimInput,
  updateClaimInput,
  rsvpInput,
  formObject,
  parsePoundsToPence,
  announcementInput,
  hostEditInput,
  deleteAccountInput,
  signOutInput,
  songInput,
  photoInput,
  hostAddItemInput,
  hostSetItemQtyInput,
  appAppleSignInInput,
  appHostFields,
  jsonFields,
  readableIssues,
} from '@/lib/validation'
import { ANNOUNCEMENT_MAX_CHARS } from '@/lib/limits'

// A valid v4 UUID (version digit 4, variant digit 8), like gen_random_uuid() makes:
// zod 4's .uuid() enforces RFC 9562, so the all-ones placeholder no longer parses.
const UUID = '11111111-1111-4111-8111-111111111111'

describe('validatePaymentUrl', () => {
  it('accepts https monzo.me / paypal.me / revolut.me', () => {
    expect(validatePaymentUrl('https://monzo.me/sam')).toEqual({ ok: true, url: 'https://monzo.me/sam' })
    expect(validatePaymentUrl('https://paypal.me/sam').ok).toBe(true)
    expect(validatePaymentUrl('https://www.paypal.me/sam').ok).toBe(true)
    expect(validatePaymentUrl('https://revolut.me/sam').ok).toBe(true)
  })
  it('rejects non-TLS', () => {
    expect(validatePaymentUrl('http://monzo.me/sam')).toMatchObject({ ok: false, reason: 'must_be_https' })
    expect(validatePaymentUrl('http://revolut.me/sam')).toMatchObject({ ok: false, reason: 'must_be_https' })
  })
  it('rejects non-allowlisted hosts', () => {
    expect(validatePaymentUrl('https://evil.com/pay')).toMatchObject({ ok: false, reason: 'host_not_allowed' })
  })
  it('is not fooled by the userinfo "@" trick (hostname is evil.com)', () => {
    expect(validatePaymentUrl('https://monzo.me@evil.com/pay')).toMatchObject({ ok: false })
    expect(validatePaymentUrl('https://revolut.me@evil.com/pay')).toMatchObject({ ok: false })
  })
  it('rejects lookalike domains', () => {
    expect(validatePaymentUrl('https://evil-monzo.me/pay')).toMatchObject({ ok: false, reason: 'host_not_allowed' })
    expect(validatePaymentUrl('https://revolut.me.evil.com/pay')).toMatchObject({ ok: false, reason: 'host_not_allowed' })
    expect(validatePaymentUrl('https://notrevolut.me/pay')).toMatchObject({ ok: false, reason: 'host_not_allowed' })
  })
  it('rejects empty / garbage', () => {
    expect(validatePaymentUrl('').ok).toBe(false)
    expect(validatePaymentUrl('not a url').ok).toBe(false)
  })
})

describe('createPartyInput', () => {
  it('keeps a well-formed ref and reads a junk one as absent, never refusing the party', () => {
    const ok = createPartyInput.safeParse({ title: 'x', template_key: 'bbq', ref: 'Google.com' })
    expect(ok.success && ok.data.ref).toBe('google.com')
    const junk = createPartyInput.safeParse({ title: 'x', template_key: 'bbq', ref: '<x>' })
    expect(junk.success).toBe(true)
    expect(junk.success && junk.data.ref).toBeUndefined()
  })
  it('requires a title', () => {
    expect(createPartyInput.safeParse({ template_key: 'bbq' }).success).toBe(false)
  })
  it('accepts a minimal valid party', () => {
    expect(createPartyInput.safeParse({ title: 'BBQ', template_key: 'bbq' }).success).toBe(true)
  })
  it('rejects an unknown template', () => {
    expect(createPartyInput.safeParse({ title: 'x', template_key: 'rave' }).success).toBe(false)
  })
  it('coerces headcount and rejects negatives', () => {
    expect(createPartyInput.safeParse({ title: 'x', template_key: 'bbq', headcount_est: '20' }).success).toBe(true)
    expect(createPartyInput.safeParse({ title: 'x', template_key: 'bbq', headcount_est: '-1' }).success).toBe(false)
  })
})

describe('claimInput', () => {
  it('requires a uuid item_id, qty >= 1, and a name', () => {
    expect(claimInput.safeParse({ slug: 'abc', item_id: 'nope', qty: '1', guest_name: 'A' }).success).toBe(false)
    expect(claimInput.safeParse({ slug: 'abc', item_id: UUID, qty: '2', guest_name: 'A' }).success).toBe(true)
    expect(claimInput.safeParse({ slug: 'abc', item_id: UUID, qty: '0', guest_name: 'A' }).success).toBe(false)
    expect(claimInput.safeParse({ slug: 'abc', item_id: UUID, qty: '1', guest_name: '' }).success).toBe(false)
  })
})

describe('updateClaimInput', () => {
  it('requires a uuid claim_id and qty >= 1 (no name: the row keeps its own)', () => {
    expect(updateClaimInput.safeParse({ slug: 'abc', claim_id: 'nope', qty: '1' }).success).toBe(false)
    expect(updateClaimInput.safeParse({ slug: 'abc', claim_id: UUID, qty: '3' }).success).toBe(true)
    expect(updateClaimInput.safeParse({ slug: 'abc', claim_id: UUID, qty: '0' }).success).toBe(false)
    expect(updateClaimInput.safeParse({ slug: 'abc', claim_id: UUID, qty: '-2' }).success).toBe(false)
  })
})

describe('rsvpInput', () => {
  it('only allows yes/no/maybe', () => {
    expect(rsvpInput.safeParse({ slug: 'a', status: 'going', party_size: '1', guest_name: 'A' }).success).toBe(false)
    expect(rsvpInput.safeParse({ slug: 'a', status: 'yes', party_size: '2', guest_name: 'A' }).success).toBe(true)
  })

  // Food needs: one comma-joined field. Absent keeps what's stored, 'none' clears,
  // anything else must name only the eight keys.
  it('reads food needs from one comma-joined field', () => {
    const base = { slug: 'a', status: 'yes', party_size: '1', guest_name: 'A' }
    const ok = (dietary?: string) => {
      const r = rsvpInput.safeParse(dietary === undefined ? base : { ...base, dietary })
      expect(r.success).toBe(true)
      return r.success ? r.data.dietary : 'failed'
    }
    expect(ok()).toBeUndefined()
    expect(ok('none')).toEqual([])
    expect(ok('vegan,vegetarian,vegan')).toEqual(['vegetarian', 'vegan'])
    expect(ok(' gluten_free , no_alcohol ')).toEqual(['gluten_free', 'no_alcohol'])
    for (const bad of ['meat', 'vegan,', 'vegan,pescatarian', 'x'.repeat(300), ',']) {
      const r = rsvpInput.safeParse({ ...base, dietary: bad })
      expect(r.success, bad).toBe(false)
      if (!r.success) expect(r.error.issues[0]?.message).toBe('Choose food needs from the list.')
    }
  })
})

describe('formObject', () => {
  it("trims values and maps '' -> undefined", () => {
    const fd = new FormData()
    fd.set('a', '  hi  ')
    fd.set('b', '')
    const o = formObject(fd)
    expect(o.a).toBe('hi')
    expect(o.b).toBeUndefined()
  })

  it('reads anything that is not form data (a junk Server Action argument) as an empty form', () => {
    for (const junk of ['slug=x', null, undefined, 42, ['a'], { slug: 'x' }]) {
      expect(formObject(junk as unknown as FormData)).toEqual({})
    }
  })
})

describe('parsePoundsToPence', () => {
  it('parses pounds and pence into integer pence', () => {
    expect(parsePoundsToPence('40')).toEqual({ ok: true, pence: 4000 })
    expect(parsePoundsToPence('40.5')).toEqual({ ok: true, pence: 4050 })
    expect(parsePoundsToPence('40.50')).toEqual({ ok: true, pence: 4050 })
    expect(parsePoundsToPence('£12.05')).toEqual({ ok: true, pence: 1205 })
    expect(parsePoundsToPence(' 7 ')).toEqual({ ok: true, pence: 700 })
  })
  it("treats empty as 'clear it', not as zero", () => {
    expect(parsePoundsToPence('')).toEqual({ ok: true, pence: null })
    expect(parsePoundsToPence(undefined)).toEqual({ ok: true, pence: null })
  })
  it('rejects anything it cannot read exactly (never coerces to 0)', () => {
    expect(parsePoundsToPence('4O').ok).toBe(false) // letter O, not a zero
    expect(parsePoundsToPence('-5').ok).toBe(false)
    expect(parsePoundsToPence('12.345').ok).toBe(false) // sub-penny precision
    expect(parsePoundsToPence('1e5').ok).toBe(false)
    expect(parsePoundsToPence('40 quid').ok).toBe(false)
  })
  it('caps at £100,000 to match the DB CHECK in 0012', () => {
    expect(parsePoundsToPence('100000')).toEqual({ ok: true, pence: 10_000_000 })
    expect(parsePoundsToPence('100000.01')).toMatchObject({ ok: false, reason: 'too_large' })
    expect(parsePoundsToPence('999999.99')).toMatchObject({ ok: false, reason: 'too_large' })
  })
})

describe('announcementInput', () => {
  it('requires a non-empty body within the cap', () => {
    expect(announcementInput.safeParse({ slug: 'a', body: 'We moved inside' }).success).toBe(true)
    expect(announcementInput.safeParse({ slug: 'a', body: '   ' }).success).toBe(false)
    expect(announcementInput.safeParse({ slug: 'a', body: 'x'.repeat(ANNOUNCEMENT_MAX_CHARS) }).success).toBe(true)
    expect(announcementInput.safeParse({ slug: 'a', body: 'x'.repeat(ANNOUNCEMENT_MAX_CHARS + 1) }).success).toBe(false)
  })
  it('requires a slug — the capability is never optional', () => {
    expect(announcementInput.safeParse({ body: 'hi' }).success).toBe(false)
  })
})

// Host display name (0022): optional, trimmed, capped at the column CHECK (60).
// formObject maps '' → undefined, so a cleared field validates and the action
// stores null — the guest page then falls back to the title-derived guess.
describe('hostEditInput.host_name', () => {
  const base = { title: 'Summer BBQ' }
  it('is optional and trimmed', () => {
    expect(hostEditInput.parse(base).host_name).toBeUndefined()
    expect(hostEditInput.parse({ ...base, host_name: '  Maya ' }).host_name).toBe('Maya')
  })
  it('rejects more than 60 characters', () => {
    expect(hostEditInput.safeParse({ ...base, host_name: 'x'.repeat(61) }).success).toBe(false)
    expect(hostEditInput.safeParse({ ...base, host_name: 'x'.repeat(60) }).success).toBe(true)
  })
})

describe('deleteAccountInput', () => {
  const fd = (confirm: string) => {
    const f = new FormData()
    f.set('confirm', confirm)
    return formObject(f)
  }

  it('accepts DELETE, with surrounding whitespace trimmed by formObject', () => {
    expect(deleteAccountInput.safeParse(fd('DELETE')).success).toBe(true)
    expect(deleteAccountInput.safeParse(fd('  DELETE \n')).success).toBe(true)
  })

  it('refuses anything else, lowercase included', () => {
    expect(deleteAccountInput.safeParse(fd('delete')).success).toBe(false)
    expect(deleteAccountInput.safeParse(fd('')).success).toBe(false)
    expect(deleteAccountInput.safeParse({}).success).toBe(false)
  })
})

describe('signOutInput', () => {
  it('takes then=signin or nothing', () => {
    expect(signOutInput.safeParse({ then: 'signin' }).data).toEqual({ then: 'signin' })
    expect(signOutInput.safeParse({}).data).toEqual({})
  })

  it('refuses an unknown then', () => {
    expect(signOutInput.safeParse({ then: 'https://evil.example' }).success).toBe(false)
    expect(signOutInput.safeParse({ then: 'parties' }).success).toBe(false)
  })
})

// Text typed into a form can carry a NUL or a lone surrogate just as JSON can;
// Postgres refuses both, so the schema must refuse them first with a readable message.
describe('storable text', () => {
  const UNSTORABLE = 'Contains a character that can’t be stored (a NUL or an unpaired surrogate)'
  const bad = ['Sam\u0000', 'Sam\ud800']
  const firstMessage = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
    r.success ? undefined : r.error?.issues[0]?.message

  it.each(bad)('refuses %j as a guest name', (name) => {
    const r = claimInput.safeParse({ slug: 'abc', item_id: UUID, qty: 1, guest_name: name })
    expect(r.success).toBe(false)
    expect(firstMessage(r)).toBe(UNSTORABLE)
  })
  it.each(bad)('refuses %j as a song title', (title) => {
    const r = songInput.safeParse({ slug: 'abc', title, guest_name: 'Sam' })
    expect(r.success).toBe(false)
    expect(firstMessage(r)).toBe(UNSTORABLE)
  })
  it.each(bad)('refuses %j as a party title', (title) => {
    const r = createPartyInput.safeParse({ title, template_key: 'bbq' })
    expect(r.success).toBe(false)
    expect(firstMessage(r)).toBe(UNSTORABLE)
  })
  it('refuses a NUL in a host-edited title and a bring-list item name', () => {
    expect(hostEditInput.safeParse({ slug: 'abc', title: 'x\u0000' }).success).toBe(false)
    expect(hostAddItemInput.safeParse({ name: 'x\ud800', qty_needed: 1 }).success).toBe(false)
  })
  it('refuses a NUL in a name Apple hands the app on first sign-in', () => {
    const r = appAppleSignInInput.safeParse({
      identityToken: 't',
      authorizationCode: 'c',
      nonce: 'a'.repeat(43),
      fullName: { givenName: 'Sam\u0000', familyName: null },
    })
    expect(r.success).toBe(false)
    expect(firstMessage(r)).toBe(UNSTORABLE)
  })
  it.each(bad)('refuses %j as an announcement body', (body) => {
    const r = announcementInput.safeParse({ slug: 'abc', body })
    expect(r.success).toBe(false)
    expect(firstMessage(r)).toBe(UNSTORABLE)
  })
})

describe('appHostFields / jsonFields', () => {
  it('refuses an unknown key by name and keeps values as strings', () => {
    const s = appHostFields(['title', 'vibe'] as const)
    const bad = s.safeParse({ title: 'x', nope: 'y' })
    expect(bad.success).toBe(false)
    expect(readableIssues(bad.error!)).toEqual([{ field: '(body)', message: 'Unrecognized key: "nope"' }])
    expect(s.safeParse({ title: 42 }).success).toBe(false)
  })
  it('jsonFields trims and turns empty strings into undefined', () => {
    expect(jsonFields({ a: '  x ', b: '', c: undefined })).toEqual({ a: 'x', b: undefined, c: undefined })
  })
})

describe('requiredText messages', () => {
  it('keeps the missing/blank message off the length check', () => {
    const msg = (v: unknown) => hostEditInput.safeParse({ title: v }).error?.issues[0]?.message
    expect(msg(undefined)).toBe('Give your party a title')
    expect(msg('  ')).toBe('Give your party a title')
    expect(msg('x'.repeat(121))).not.toBe('Give your party a title')
    expect(msg('x'.repeat(121))).toMatch(/120|long/i)
  })
})

describe('guest text filter', () => {
  const BAD = 'cunt'
  const msg = (r: { success: boolean; error?: { issues: { message: string }[] } }) => (r.success ? null : r.error?.issues[0]?.message)
  const FRIENDLY = 'Please keep it friendly'

  it('refuses a blocked term in every guest text field, with the exact message', () => {
    expect(msg(claimInput.safeParse({ slug: 'abc', item_id: UUID, qty: '1', guest_name: BAD }))).toBe(FRIENDLY)
    expect(msg(rsvpInput.safeParse({ slug: 'abc', status: 'yes', party_size: '1', guest_name: BAD }))).toBe(FRIENDLY)
    expect(msg(songInput.safeParse({ slug: 'abc', title: 'x', guest_name: BAD }))).toBe(FRIENDLY)
    expect(msg(photoInput.safeParse({ slug: 'abc', guest_name: BAD }))).toBe(FRIENDLY)
  })

  it('still passes ordinary and optional values', () => {
    expect(claimInput.safeParse({ slug: 'abc', item_id: UUID, qty: '1', guest_name: 'Dick' }).success).toBe(true)
    expect(songInput.safeParse({ slug: 'abc', title: 'x', guest_name: 'A' }).success).toBe(true)
    expect(photoInput.safeParse({ slug: 'abc' }).success).toBe(true)
  })

  it('keeps the existing messages for empty input', () => {
    expect(msg(claimInput.safeParse({ slug: 'abc', item_id: UUID, qty: '1', guest_name: '' }))).toBe('Please add your name')
  })

  it('does not filter song titles or artists (real titles carry listed words)', () => {
    expect(songInput.safeParse({ slug: 'abc', title: 'Niggas in Paris', artist: 'Jay-Z & Kanye West', guest_name: 'A' }).success).toBe(true)
    expect(songInput.safeParse({ slug: 'abc', title: 'Porn Star Dancing', guest_name: 'A' }).success).toBe(true)
  })

  it('does not filter the host’s own text', () => {
    expect(hostAddItemInput.safeParse({ name: BAD, qty_needed: 1 }).success).toBe(true)
    expect(hostEditInput.safeParse({ title: BAD }).success).toBe(true)
  })
})

// "Have we got enough?": the rule "one for every N guests" and an amount edit.
describe('item rules and amounts', () => {
  const RULE_MSG = 'Enter the rule as a number of guests, from 1 to 1000'
  it('addItem takes an optional rule, 1 to 1000 guests', () => {
    expect(hostAddItemInput.parse({ name: 'Burgers', qty_needed: '4', per_guests: '1' }).per_guests).toBe(1)
    expect(hostAddItemInput.parse({ name: 'Burgers', qty_needed: '4' }).per_guests).toBeUndefined()
    for (const bad of ['0', '1001', '2.5', 'lots']) {
      const r = hostAddItemInput.safeParse({ name: 'Burgers', qty_needed: '4', per_guests: bad })
      expect(r.success, bad).toBe(false)
      if (!r.success) expect(r.error.issues[0].message).toBe(RULE_MSG)
    }
  })
  it('an amount edit keeps the rule when absent, sets it from a number, clears it with none', () => {
    const id = '00000000-0000-4000-8000-000000000000'
    expect(hostSetItemQtyInput.parse({ item_id: id, qty_needed: '5' })).toEqual({ item_id: id, qty_needed: 5 })
    expect(hostSetItemQtyInput.parse({ item_id: id, qty_needed: '5', per_guests: '10' }).per_guests).toBe(10)
    expect(hostSetItemQtyInput.parse({ item_id: id, qty_needed: '5', per_guests: 'none' }).per_guests).toBeNull()
    const r = hostSetItemQtyInput.safeParse({ item_id: id, qty_needed: '5', per_guests: '0' })
    expect(!r.success && r.error.issues[0].message).toBe(RULE_MSG)
    const q = hostSetItemQtyInput.safeParse({ item_id: id, qty_needed: 'x' })
    expect(!q.success && q.error.issues[0].message).toBe('Enter how many are needed')
  })
})
