import { describe, it, expect, beforeAll, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { listAnnouncements, announcementRecipients, emailAnnouncement, ANNOUNCEMENT_SEND_GROUP, ANNOUNCEMENT_SEND_BUDGET_MS, ANNOUNCEMENT_GROUP_SLOT_MS, announcementNotice } from '@/lib/announcements'
import type { Email } from '@/lib/email'

// Runs against the real local Supabase; self-skips without the secret key.
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

async function makeParty(): Promise<string> {
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: 'it' + rnd(8), host_token: 'h' + rnd(24), title: 'IT' })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return data.id as string
}

async function makeAnnouncement(partyId: string, body: string): Promise<string> {
  const { data, error } = await sb.from('announcements').insert({ party_id: partyId, body }).select('id').single()
  if (error) throw new Error(error.message)
  return data.id as string
}

async function makeRsvp(
  partyId: string,
  status: 'yes' | 'no' | 'maybe',
  email: string | null,
  confirmed = true,
): Promise<string> {
  const { data, error } = await sb
    .from('rsvps')
    .insert({
      party_id: partyId,
      guest_token: 'g' + rnd(24),
      guest_name: 'Guest ' + rnd(4),
      status,
      party_size: 1,
      reminder_email: email,
      reminder_email_confirmed_at: email && confirmed ? new Date().toISOString() : null,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return data.id as string
}

dbDescribe('announcements', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it("lists only the party's own announcements, newest first", async () => {
    const a = await makeParty()
    const b = await makeParty()
    // Explicit timestamps: now() is stable within a transaction, so two rows inserted
    // together would tie and make the ordering assertion flaky.
    const older = new Date(Date.now() - 60_000).toISOString()
    const newer = new Date().toISOString()
    const { error } = await sb.from('announcements').insert([
      { party_id: a, body: 'first', created_at: older },
      { party_id: a, body: 'second', created_at: newer },
      { party_id: b, body: 'other party', created_at: newer },
    ])
    expect(error).toBeNull()

    expect((await listAnnouncements(a)).map((x) => x.body)).toEqual(['second', 'first'])
    expect((await listAnnouncements(b)).map((x) => x.body)).toEqual(['other party'])
  })

  it('emails only yes/maybe guests who left an address', async () => {
    const p = await makeParty()
    const going = await makeRsvp(p, 'yes', 'going@example.com')
    const maybe = await makeRsvp(p, 'maybe', 'maybe@example.com')
    await makeRsvp(p, 'no', 'nope@example.com') // said no: opted out of the party
    await makeRsvp(p, 'yes', null) // never left an address: never asked for updates

    const recipients = await announcementRecipients(p)
    expect(recipients.map((r) => r.rsvpId).sort()).toEqual([going, maybe].sort())
    expect(recipients.map((r) => r.email).sort()).toEqual(['going@example.com', 'maybe@example.com'])
  })

  it('never emails an unconfirmed address, and emails a shared address once', async () => {
    const p = await makeParty()
    const first = await makeRsvp(p, 'yes', 'shared@example.com')
    await makeRsvp(p, 'maybe', 'shared@example.com') // same person, second device
    await makeRsvp(p, 'yes', 'unconfirmed@example.com', false) // typed in, never confirmed

    const recipients = await announcementRecipients(p)
    expect(recipients).toEqual([{ rsvpId: first, email: 'shared@example.com' }])
  })

  it('claims each (guest, announcement) send exactly once', async () => {
    const p = await makeParty()
    const rsvpId = await makeRsvp(p, 'yes', 'claim@example.com')
    const annA = await makeAnnouncement(p, 'a')
    const annB = await makeAnnouncement(p, 'b')
    const claimAnnouncement = (announcementId: string) =>
      sb.from('email_sends').insert({ party_id: p, rsvp_id: rsvpId, kind: 'announcement', announcement_id: announcementId })

    expect((await claimAnnouncement(annA)).error).toBeNull()
    // The idempotency guard: a retry can't email the same guest twice...
    expect((await claimAnnouncement(annA)).error?.code).toBe('23505')
    // ...but a NEW announcement still reaches them.
    expect((await claimAnnouncement(annB)).error).toBeNull()

    // Reminder/recap rows have a null announcement_id and keep their plain
    // (rsvp_id, kind) uniqueness — the cron's guard is unchanged by the rename.
    const claimReminder = () => sb.from('email_sends').insert({ party_id: p, rsvp_id: rsvpId, kind: 'reminder' })
    expect((await claimReminder()).error).toBeNull()
    expect((await claimReminder()).error?.code).toBe('23505')
  })

  it('emails in small groups, one group after another, and says how many went out', async () => {
    const p = await makeParty()
    const addrs = Array.from({ length: 12 }, () => `group-${rnd()}@example.com`)
    for (const a of addrs) await makeRsvp(p, 'yes', a)
    const ann = await makeAnnouncement(p, 'Doors at 7')

    let inFlight = 0
    let most = 0
    const sentTo: string[] = []
    const failOne = addrs[3]
    const send = async (e: Email) => {
      inFlight++
      most = Math.max(most, inFlight)
      await new Promise((r) => setTimeout(r, 20))
      inFlight--
      sentTo.push(e.to)
      return e.to === failOne ? ('unknown' as const) : ('sent' as const)
    }
    const result = await emailAnnouncement(p, 'slug' + rnd(), ann, 'Doors at 7', { send })

    expect(ANNOUNCEMENT_SEND_GROUP).toBe(5)
    expect(most).toBe(ANNOUNCEMENT_SEND_GROUP) // never the whole list at once
    expect(sentTo.sort()).toEqual([...addrs].sort())
    expect(result).toEqual({ reached: 11, recipients: 12, limit: 'ok' })
  })

  // A pretend clock: sleeping moves it on, and a sender can spend time on it.
  const fakeClock = (start = 1_000_000) => {
    let t = start
    const slept: number[] = []
    return {
      slept,
      advance: (ms: number) => void (t += ms),
      clock: {
        now: () => t,
        sleep: async (ms: number) => {
          slept.push(ms)
          t += ms
        },
      },
    }
  }

  it('paces the groups: never more than 5 sends started in any 500ms slot, however fast Resend answers', async () => {
    const p = await makeParty()
    const addrs = Array.from({ length: 12 }, () => `pace-${rnd()}@example.com`)
    for (const a of addrs) await makeRsvp(p, 'yes', a)
    const ann = await makeAnnouncement(p, 'Doors at 7')
    const c = fakeClock()
    const starts: number[] = []
    const send = async () => {
      starts.push(c.clock.now())
      return 'sent' as const // answers at once
    }
    const result = await emailAnnouncement(p, 'slug', ann, 'Doors at 7', { send, clock: c.clock })
    expect(result).toEqual({ reached: 12, recipients: 12, limit: 'ok' })
    expect(ANNOUNCEMENT_GROUP_SLOT_MS).toBe(500)
    for (const t of starts) {
      expect(starts.filter((u) => u >= t && u < t + ANNOUNCEMENT_GROUP_SLOT_MS).length).toBeLessThanOrEqual(5)
    }
    expect(c.slept).toEqual([500, 500]) // between groups only, never after the last
  })

  it('waits only the rest of the slot when a group was slow', async () => {
    const p = await makeParty()
    for (let i = 0; i < 6; i++) await makeRsvp(p, 'yes', `slow-${rnd()}@example.com`)
    const ann = await makeAnnouncement(p, 'x')
    const c = fakeClock()
    let first = true
    const send = async () => {
      if (first) {
        first = false
        c.advance(300)
      }
      return 'sent' as const
    }
    await emailAnnouncement(p, 'slug', ann, 'x', { send, clock: c.clock })
    expect(c.slept).toEqual([200])
  })

  it('stops starting groups once its time is spent, and leaves no claim unsettled', async () => {
    const p = await makeParty()
    const addrs = Array.from({ length: 12 }, () => `budget-${rnd()}@example.com`)
    for (const a of addrs) await makeRsvp(p, 'yes', a)
    const ann = await makeAnnouncement(p, 'Doors at 7')
    const c = fakeClock()
    const sentTo: string[] = []
    // Each send spends 5s of the pretend clock: the first group (5 sends, 25s) spends
    // the whole 20s budget, so no second group starts. Real setup time doesn't count.
    const send = async (e: Email) => {
      c.advance(5000)
      sentTo.push(e.to)
      return 'sent' as const
    }
    const result = await emailAnnouncement(p, 'slug', ann, 'Doors at 7', { send, clock: c.clock })
    expect(ANNOUNCEMENT_SEND_BUDGET_MS).toBe(20_000)
    expect(sentTo).toHaveLength(ANNOUNCEMENT_SEND_GROUP) // the group already started finishes
    expect(result).toEqual({ reached: ANNOUNCEMENT_SEND_GROUP, recipients: 12, limit: 'ok' })

    // Every claim taken was settled; the guests not reached have no claim at all.
    const { data: claims } = await sb.from('email_sends').select('outcome').eq('announcement_id', ann)
    expect(claims).toHaveLength(ANNOUNCEMENT_SEND_GROUP)
    expect(claims!.every((c) => c.outcome === 'sent')).toBe(true)
  })

  it('counts an unsubscribed guest as reached, so the count reveals nothing', async () => {
    const p = await makeParty()
    const gone = `gone-${rnd()}@example.com`
    await makeRsvp(p, 'yes', gone)
    await makeRsvp(p, 'yes', `here-${rnd()}@example.com`)
    const { error } = await sb.from('email_suppressions').insert({ email: gone })
    if (error) throw new Error(error.message)
    try {
      const ann = await makeAnnouncement(p, 'x')
      const result = await emailAnnouncement(p, 'slug', ann, 'x', { send: async () => 'sent' as const })
      expect(result).toEqual({ reached: 2, recipients: 2, limit: 'ok' })
    } finally {
      await sb.from('email_suppressions').delete().eq('email', gone)
    }
  })

  it('reports nobody reached when no email went out, so an unsubscribe still shows nothing', async () => {
    const p = await makeParty()
    const gone = `gone-${rnd()}@example.com`
    await makeRsvp(p, 'yes', gone)
    await makeRsvp(p, 'yes', `here-${rnd()}@example.com`)
    const { error } = await sb.from('email_suppressions').insert({ email: gone })
    if (error) throw new Error(error.message)
    try {
      const ann = await makeAnnouncement(p, 'x')
      // The provider refuses every send: the unsubscribed guest alone must not read as 1 of 2.
      const result = await emailAnnouncement(p, 'slug', ann, 'x', { send: async () => 'refused' as const })
      expect(result).toEqual({ reached: 0, recipients: 2, limit: 'ok' })
    } finally {
      await sb.from('email_suppressions').delete().eq('email', gone)
    }
  })

  it('says nobody was emailed when there is nobody to email', async () => {
    const p = await makeParty()
    await makeRsvp(p, 'no', `nope-${rnd()}@example.com`)
    const ann = await makeAnnouncement(p, 'x')
    expect(await emailAnnouncement(p, 'slug', ann, 'x', { send: async () => 'sent' as const })).toEqual({
      reached: 0,
      recipients: 0,
      limit: 'ok',
    })
  })

  it('releases the claim of a send Resend refused, so a re-post reaches them', async () => {
    const p = await makeParty()
    const rsvp = await makeRsvp(p, 'yes', `refused-${rnd()}@example.com`)
    const ann = await makeAnnouncement(p, 'x')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await emailAnnouncement(p, 'slug', ann, 'x', { send: async () => 'refused' as const })).toEqual({
        reached: 0,
        recipients: 1,
        limit: 'ok',
      })
    } finally {
      vi.restoreAllMocks()
    }
    const { count } = await sb.from('email_sends').select('id', { count: 'exact', head: true }).eq('rsvp_id', rsvp)
    expect(count).toBe(0)
  })

  it("tells the host how many guests were emailed, and nothing when there was nobody", () => {
    expect(announcementNotice({ reached: 0, recipients: 0, limit: 'ok' })).toBeUndefined()
    expect(announcementNotice({ reached: 1, recipients: 1, limit: 'ok' })).toBe('Update posted and emailed to 1 guest ✓')
    expect(announcementNotice({ reached: 14, recipients: 14, limit: 'ok' })).toBe('Update posted and emailed to 14 guests ✓')
    expect(announcementNotice({ reached: 40, recipients: 100, limit: 'ok' })).toBe(
      'Update posted ✓ Emailed 40 of 100 guests. Everyone will see it on the party page.',
    )
    expect(announcementNotice({ reached: 0, recipients: 3, limit: 'ok' })).toBe(
      "Update posted ✓ The email to guests didn't go out, but they'll see it on the party page.",
    )
    expect(announcementNotice({ reached: 0, recipients: 3, limit: 'over' })).toBe(
      'Update posted ✓ Not emailed: this party has sent its 5 email updates for today. Guests will see it on the party page.',
    )
    // The limiter being down is not the host's doing: never "you've used your 5".
    expect(announcementNotice({ reached: 0, recipients: 3, limit: 'unavailable' })).toBe(
      "Update posted ✓ It couldn't be emailed just now. Guests will see it on the party page.",
    )
  })

  it('rejects an over-long announcement in the database, not just in zod', async () => {
    const p = await makeParty()
    const { error } = await sb.from('announcements').insert({ party_id: p, body: 'x'.repeat(401) })
    expect(error?.code).toBe('23514') // check_violation
  })

  it('cascades away with its party', async () => {
    const p = await makeParty()
    await makeAnnouncement(p, 'bye')
    await sb.from('parties').delete().eq('id', p)
    expect(await listAnnouncements(p)).toEqual([])
  })
})
