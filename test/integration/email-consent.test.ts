import { describe, it, expect, beforeAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { confirmGuestEmailToken, freshConfirmation, CONFIRM_TOKEN_TTL_MS } from '@/lib/email-consent'
import { POST, GET } from '@/app/api/email/unsubscribe/route'
import { inboxKey, sendGuestEmail, suppressEmail, unsubscribeToken } from '@/lib/guest-mail'

// Runs against the real local Supabase; self-skips without the secret key.
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

async function makeParty(): Promise<{ id: string; slug: string }> {
  const slug = 'it' + rnd(8)
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: 'h' + rnd(24), title: 'Consent Party' })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, slug }
}

/** An RSVP with a pending confirmation whose raw token we hold. */
async function pendingRsvp(partyId: string, sentAt = new Date()) {
  const { token, columns } = freshConfirmation('rsvp', sentAt)
  const { data, error } = await sb
    .from('rsvps')
    .insert({
      party_id: partyId,
      guest_token: 'g' + rnd(24),
      guest_name: 'Guest',
      status: 'yes',
      party_size: 1,
      reminder_email: `c-${rnd()}@example.com`,
      ...columns,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, token }
}

const confirmedAt = async (id: string) =>
  (await sb.from('rsvps').select('reminder_email_confirmed_at').eq('id', id).single()).data
    ?.reminder_email_confirmed_at

dbDescribe('guest email confirmation', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('confirms with the emailed token exactly once', async () => {
    const party = await makeParty()
    const r = await pendingRsvp(party.id)
    expect(await confirmGuestEmailToken('rsvp', r.token)).toMatchObject({ ok: true, slug: party.slug })
    expect(await confirmedAt(r.id)).not.toBeNull()
    expect(await confirmGuestEmailToken('rsvp', r.token)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects a token sent over 7 days ago as expired', async () => {
    const party = await makeParty()
    const r = await pendingRsvp(party.id, new Date(Date.now() - CONFIRM_TOKEN_TTL_MS - 24 * 3600e3))
    expect(await confirmGuestEmailToken('rsvp', r.token)).toEqual({ ok: false, reason: 'expired' })
    expect(await confirmedAt(r.id)).toBeNull()
  })


  it('rejects garbage and over-long tokens without a query', async () => {
    expect(await confirmGuestEmailToken('rsvp', '')).toEqual({ ok: false, reason: 'invalid' })
    expect(await confirmGuestEmailToken('rsvp', 'x'.repeat(101))).toEqual({ ok: false, reason: 'invalid' })
  })
})

dbDescribe('one-click unsubscribe endpoint', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  const url = (e: string, t: string) =>
    `http://localhost:3000/api/email/unsubscribe?e=${encodeURIComponent(e)}&t=${encodeURIComponent(t)}`
  const suppressed = async (e: string) =>
    !!(await sb.from('email_suppressions').select('email').eq('email', e).maybeSingle()).data

  it('POST with a valid token suppresses the address (RFC 8058)', async () => {
    const e = `u-${rnd()}@example.com`
    const res = await POST(new Request(url(e, unsubscribeToken(e)), { method: 'POST', body: 'List-Unsubscribe=One-Click' }))
    expect(res.status).toBe(200)
    expect(await suppressed(e)).toBe(true)
    // Idempotent.
    expect((await POST(new Request(url(e, unsubscribeToken(e)), { method: 'POST' }))).status).toBe(200)
  })

  it('POST with a bad token writes nothing', async () => {
    const e = `u-${rnd()}@example.com`
    const res = await POST(new Request(url(e, unsubscribeToken('someone-else@example.com')), { method: 'POST' }))
    expect(res.status).toBe(400)
    expect(await suppressed(e)).toBe(false)
  })

  it('GET never writes: it 303s to the page with the button', async () => {
    const e = `u-${rnd()}@example.com`
    const res = await GET(new Request(url(e, unsubscribeToken(e))))
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toContain('/unsubscribe?e=')
    expect(await suppressed(e)).toBe(false)
  })
})

dbDescribe('unsubscribing covers every spelling of the inbox', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  const partyId = '00000000-0000-4000-8000-000000000000'
  const send = (to: string) =>
    sendGuestEmail({ to, subject: 's', text: 't', html: '<p>t</p>' }, { partyId, kind: 'transactional', send: async () => true })

  it('a plus-tag or (for Gmail) dots and googlemail.com reach the same suppressed inbox', async () => {
    const name = `u${rnd()}`
    expect(await suppressEmail(`${name}+party@gmail.com`)).toBe(true)
    expect(await send(`${name}+other@gmail.com`)).toBe('suppressed')
    expect(await send(`${name.slice(0, 2)}.${name.slice(2)}@googlemail.com`)).toBe('suppressed')
    expect(await send(`${name}@gmail.com`)).toBe('suppressed')
    expect(await send(`${name}x@gmail.com`)).toBe('sent')

    const other = `o${rnd()}`
    expect(await suppressEmail(`${other}+a@example.com`)).toBe(true)
    expect(await send(`${other}+b@example.com`)).toBe('suppressed')
    expect(await send(`${other}@example.com`)).toBe('suppressed')
    // Dots only fold for Gmail.
    expect(await send(`${other.slice(0, 2)}.${other.slice(2)}@example.com`)).toBe('sent')
  })
})
