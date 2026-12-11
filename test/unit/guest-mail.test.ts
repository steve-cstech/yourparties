import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createHmac } from 'node:crypto'
import {
  unsubscribeToken,
  verifyUnsubscribeToken,
  withUnsubscribe,
  guestMailAllowed,
  dedupeByEmail,
  inboxKey,
  resultForSend,
} from '@/lib/guest-mail'
import { shouldSendConfirmation, emailStatus, CONFIRM_RESEND_AFTER_MS } from '@/lib/email-consent'
import { confirmEmail } from '@/lib/email'

const KEY = 'test-email-link-secret'
beforeEach(() => {
  vi.stubEnv('EMAIL_LINK_SECRET', KEY)
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://yourparties.com')
  // No Redis: the limiter is the in-memory one, as in local dev.
  for (const k of ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN']) vi.stubEnv(k, '')
})
afterEach(() => vi.unstubAllEnvs())

const rnd = () => Math.random().toString(36).slice(2, 10)

describe('unsubscribe tokens', () => {
  it('verifies the token minted for the same address, case-insensitively', () => {
    const t = unsubscribeToken('ada@example.com')
    expect(verifyUnsubscribeToken('ada@example.com', t)).toBe(true)
    expect(verifyUnsubscribeToken('ADA@Example.com', t)).toBe(true)
  })

  it('rejects a different address, a tampered token and empty input', () => {
    const t = unsubscribeToken('ada@example.com')
    expect(verifyUnsubscribeToken('bob@example.com', t)).toBe(false)
    expect(verifyUnsubscribeToken('ada@example.com', t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A'))).toBe(false)
    expect(verifyUnsubscribeToken('ada@example.com', '')).toBe(false)
    expect(verifyUnsubscribeToken('', t)).toBe(false)
  })

  it('is domain-separated: an HMAC of the bare address under the same key (e.g. OAuth state) never verifies', () => {
    const bare = createHmac('sha256', KEY).update('ada@example.com').digest('base64url')
    const wrongPrefix = createHmac('sha256', KEY).update('oauth:v1:ada@example.com').digest('base64url')
    expect(verifyUnsubscribeToken('ada@example.com', bare)).toBe(false)
    expect(verifyUnsubscribeToken('ada@example.com', wrongPrefix)).toBe(false)
  })

  it('is keyed: a different secret mints a different token', () => {
    const t = unsubscribeToken('ada@example.com')
    vi.stubEnv('EMAIL_LINK_SECRET', 'another-secret')
    expect(verifyUnsubscribeToken('ada@example.com', t)).toBe(false)
  })

  it('refuses to mint without EMAIL_LINK_SECRET in production', () => {
    vi.stubEnv('EMAIL_LINK_SECRET', '')
    vi.stubEnv('VERCEL_ENV', 'production')
    expect(() => unsubscribeToken('ada@example.com')).toThrow(/EMAIL_LINK_SECRET/)
    expect(verifyUnsubscribeToken('ada@example.com', 'anything')).toBe(false)
  })
})

describe('withUnsubscribe', () => {
  const mail = { ...confirmEmail('https://yourparties.com/email/confirm?k=rsvp&t=x'), to: 'ada@example.com' }

  it('adds RFC 8058 one-click headers pointing at the POST endpoint', () => {
    const out = withUnsubscribe(mail)
    const t = unsubscribeToken('ada@example.com')
    expect(out.headers?.['List-Unsubscribe']).toBe(
      `<https://yourparties.com/api/email/unsubscribe?e=ada%40example.com&t=${t}>`,
    )
    expect(out.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  })

  it('adds a footer link to the human unsubscribe page in both bodies', () => {
    const out = withUnsubscribe(mail)
    expect(out.text).toContain('https://yourparties.com/unsubscribe?e=ada%40example.com&t=')
    expect(out.html).toContain('href="https://yourparties.com/unsubscribe?e=ada%40example.com&amp;t=')
  })
})

describe('guestMailAllowed', () => {
  it('caps confirmations per address (10/day)', async () => {
    const addr = `cap-${rnd()}@example.com`
    for (let i = 0; i < 10; i++) expect(await guestMailAllowed(addr, 'confirm')).toBe(true)
    expect(await guestMailAllowed(addr, 'confirm')).toBe(false)
  })

  it('does NOT apply the per-address cap to transactional mail to a confirmed address', async () => {
    const addr = `cap-${rnd()}@example.com`
    for (let i = 0; i < 10; i++) await guestMailAllowed(addr, 'confirm') // an attacker burns the confirm cap…
    expect(await guestMailAllowed(addr, 'confirm')).toBe(false)
    expect(await guestMailAllowed(addr, 'transactional')).toBe(true) // …the real reminders still go
  })

  it('keeps the scheduled batches on their own budget, so announcements can\'t starve them', async () => {
    vi.stubEnv('GUEST_EMAIL_HOURLY_MAX', '0') // host-triggered mail exhausted…
    expect(await guestMailAllowed(`s-${rnd()}@example.com`, 'transactional')).toBe(false)
    expect(await guestMailAllowed(`s-${rnd()}@example.com`, 'scheduled')).toBe(true) // …reminders still go
    vi.stubEnv('GUEST_SCHEDULED_HOURLY_MAX', '0')
    expect(await guestMailAllowed(`s-${rnd()}@example.com`, 'scheduled')).toBe(false)
  })

  it('enforces the global budgets, which can be set to zero', async () => {
    vi.stubEnv('GUEST_EMAIL_HOURLY_MAX', '0')
    expect(await guestMailAllowed(`g-${rnd()}@example.com`, 'transactional')).toBe(false)
    vi.stubEnv('GUEST_CONFIRM_HOURLY_MAX', '0')
    expect(await guestMailAllowed(`g-${rnd()}@example.com`, 'confirm')).toBe(false)
  })
})

describe('inboxKey', () => {
  it.each([
    ['Name+Party@Gmail.com', 'name@gmail.com'],
    ['n.a.m.e+x@googlemail.com', 'name@gmail.com'],
    ['first.last@example.com', 'first.last@example.com'],
    ['first.last+tag@example.com', 'first.last@example.com'],
    ['+only@example.com', '+only@example.com'],
    ['...@gmail.com', '...@gmail.com'],
    ['no-at-sign', 'no-at-sign'],
  ])('%s → %s', (input, key) => {
    expect(inboxKey(input)).toBe(key)
  })

  it('shares the per-address confirmation cap across spellings of one inbox', async () => {
    const name = `cap${rnd()}`
    for (let i = 0; i < 10; i++) expect(await guestMailAllowed(`${name}+${i}@gmail.com`, 'confirm')).toBe(true)
    expect(await guestMailAllowed(`${name.slice(0, 2)}.${name.slice(2)}@gmail.com`, 'confirm')).toBe(false)
  })
})

describe('dedupeByEmail', () => {
  it('keeps the first occurrence of each address, ignoring case', () => {
    const rows = [
      { id: 1, email: 'a@x.com' },
      { id: 2, email: 'b@x.com' },
      { id: 3, email: 'A@x.com' },
    ]
    expect(dedupeByEmail(rows).map((r) => r.id)).toEqual([1, 2])
  })
})

describe('confirmation decisions', () => {
  const now = new Date('2026-10-11T12:00:00Z')
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()

  it('sends for a new or changed address', () => {
    expect(shouldSendConfirmation(null, 'a@x.com', now)).toBe(true)
    expect(shouldSendConfirmation({ email: 'a@x.com', confirmedAt: ago(1000), sentAt: ago(1000) }, 'b@x.com', now)).toBe(true)
  })

  it('never re-sends to an unchanged, confirmed address', () => {
    expect(shouldSendConfirmation({ email: 'a@x.com', confirmedAt: ago(1000), sentAt: ago(9e9) }, 'a@x.com', now)).toBe(false)
  })

  it('re-sends a pending address only after 24 hours', () => {
    const pending = (sentAt: string | null) => ({ email: 'a@x.com', confirmedAt: null, sentAt })
    expect(shouldSendConfirmation(pending(ago(60_000)), 'a@x.com', now)).toBe(false)
    expect(shouldSendConfirmation(pending(ago(CONFIRM_RESEND_AFTER_MS + 1)), 'a@x.com', now)).toBe(true)
    expect(shouldSendConfirmation(pending(null), 'a@x.com', now)).toBe(true) // last send was throttled
  })

  it('maps rows to a client-safe status', () => {
    expect(emailStatus(null)).toBe('none')
    expect(emailStatus({ email: null, confirmedAt: null, sentAt: null })).toBe('none')
    expect(emailStatus({ email: 'a@x.com', confirmedAt: null, sentAt: ago(1) })).toBe('pending')
    expect(emailStatus({ email: 'a@x.com', confirmedAt: ago(1), sentAt: ago(1) })).toBe('confirmed')
  })
})

describe('confirmEmail', () => {
  it('has fixed wording with no host-written text at all', () => {
    const link = 'https://yourparties.com/email/confirm?k=rsvp&t=x'
    const e = confirmEmail(link)
    expect(e.subject).toBe('Confirm reminders and updates for your party')
    expect(e.text).toBe(
      'One quick tap\n\n' +
        'Someone, hopefully you, asked for reminders and updates about a party on YourParties at this address.\n\n' +
        `Yes, keep me posted: ${link}\n\n` +
        "Wasn't you? Just ignore this. We won't email you again unless the button is pressed. The link expires in 7 days.",
    )
  })
})

describe('resultForSend', () => {
  it('releases a refused send (nothing went out) and keeps an unknown or false one', () => {
    expect(resultForSend(true)).toBe('sent')
    expect(resultForSend('sent')).toBe('sent')
    expect(resultForSend('refused')).toBe('throttled') // settleClaim releases it
    expect(resultForSend('unknown')).toBe('failed') // Resend may have taken it: claim kept
    expect(resultForSend(false)).toBe('failed')
  })
})
