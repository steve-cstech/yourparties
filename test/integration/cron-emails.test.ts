import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// The Supabase client is the real one behind a fault injector (test/helpers/
// faulty-client.ts), so one query can be made to fail on demand; disarmed, every
// call passes straight through.
vi.mock('@/lib/supabase-server', () => import('../helpers/faulty-server-mock'))

import { disarm, faults } from '../helpers/faulty-client'
import { runEmailBatch, runHostAgainBatch, HOST_AGAIN_DAYS } from '@/lib/cron-emails'
import type { Email } from '@/lib/email'
import { GET } from '@/app/api/cron/emails/route'
import vercelConfig from '../../vercel.json'

// Runs against the real local Supabase; self-skips without the secret key.
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

// The batches read every party in their window, whoever made it. So this file runs
// them at its own "now": a random hour between 1990 and 2010, where no real party and
// no other test's party starts. The windows then hold only this run's parties, and
// rows left behind by other test files (or a run that crashed) can neither slow the
// batches down nor change what they send. The route tests, which can't be handed a
// clock, freeze the date at NOW instead (only the date: timers still run).
const NOW = new Date(Date.UTC(1990, 0, 1) + Math.floor(Math.random() * 20 * 365 * 24) * 3600e3)

// Everything this file creates, deleted when it finishes (rsvps, items, claims,
// photos, announcements and email_sends cascade from their party).
const made = { parties: [] as string[], hosts: [] as string[], suppressed: [] as string[] }

afterAll(async () => {
  if (!SECRET) return
  const db = createClient(URL, SECRET, { auth: { persistSession: false } })
  if (made.parties.length) {
    await db.from('events').delete().in('props->>remix_of', made.parties)
    await db.from('parties').delete().in('id', made.parties)
  }
  if (made.hosts.length) await db.from('hosts').delete().in('id', made.hosts)
  if (made.suppressed.length) await db.from('email_suppressions').delete().in('email', made.suppressed)
})

async function makeParty(startsAt: Date, title: string): Promise<{ id: string; slug: string }> {
  const slug = 'it' + rnd(8)
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: 'h' + rnd(24), title, starts_at: startsAt.toISOString() })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  made.parties.push(data.id as string)
  return { id: data.id as string, slug }
}

/** Adds an address to the global unsubscribe list; it comes off again afterwards. */
async function suppress(email: string) {
  const { error } = await sb.from('email_suppressions').insert({ email })
  if (error) throw new Error(error.message)
  made.suppressed.push(email)
}

async function makeRsvp(
  partyId: string,
  status: 'yes' | 'no' | 'maybe',
  email: string,
  confirmed = true,
): Promise<{ id: string; guestToken: string }> {
  const guestToken = 'g' + rnd(24)
  const { data, error } = await sb
    .from('rsvps')
    .insert({
      party_id: partyId,
      guest_token: guestToken,
      guest_name: 'Guest ' + rnd(4),
      status,
      party_size: 1,
      reminder_email: email,
      reminder_email_confirmed_at: confirmed ? new Date().toISOString() : null,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, guestToken }
}

/** A claim needs an item row: the reminder email lists the guest's own items by name. */
async function makeClaim(partyId: string, guestToken: string, itemName: string, qty: number) {
  const { data: item, error: itemErr } = await sb
    .from('items')
    .insert({ party_id: partyId, name: itemName, qty_needed: 5, sort: 0 })
    .select('id')
    .single()
  if (itemErr) throw new Error(itemErr.message)
  const { error } = await sb
    .from('claims')
    .insert({ item_id: item.id, party_id: partyId, guest_token: guestToken, guest_name: 'G', qty })
  if (error) throw new Error(error.message)
}

const hoursFromNow = (h: number) => new Date(NOW.getTime() + h * 3600e3)
const address = () => `guest-${rnd(10)}@example.com`

/** Collects the emails a batch would send, without touching Resend. */
function collector() {
  const sent: Email[] = []
  return {
    sent,
    send: async (email: Email) => {
      sent.push(email)
      return true
    },
    to: (addr: string) => sent.filter((e) => e.to === addr),
  }
}

dbDescribe('email batches (cron)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('reminds opted-in guests the day before, with what they are bringing', async () => {
    const party = await makeParty(hoursFromNow(24), 'Batch Reminder Party')
    const addr = address()
    const rsvp = await makeRsvp(party.id, 'yes', addr)
    await makeClaim(party.id, rsvp.guestToken, 'Buns', 2)

    const mail = collector()
    await runEmailBatch('reminder', NOW, mail.send)

    const mine = mail.to(addr)
    expect(mine).toHaveLength(1)
    expect(mine[0].subject).toContain('Batch Reminder Party')
    expect(mine[0].text).toContain('Buns ×2')
    expect(mine[0].html).toContain('Buns ×2')
    // The guest link is the party's own slug, never the host token.
    expect(mine[0].html).toContain(`/p/${party.slug}`)
  })

  it('is idempotent: a second run skips what the first already sent', async () => {
    const party = await makeParty(hoursFromNow(24), 'Batch Twice Party')
    const addr = address()
    await makeRsvp(party.id, 'yes', addr)

    const first = collector()
    await runEmailBatch('reminder', NOW, first.send)
    expect(first.to(addr)).toHaveLength(1)

    const second = collector()
    const result = await runEmailBatch('reminder', NOW, second.send)
    expect(second.to(addr)).toHaveLength(0) // claimed in email_sends, so not re-sent
    expect(result.skipped).toBeGreaterThan(0)
  })

  it('reminds again when the host moves the date, and not when only the title changes', async () => {
    const party = await makeParty(hoursFromNow(24), 'Batch Moved Party')
    const addr = address()
    await makeRsvp(party.id, 'yes', addr)

    const first = collector()
    await runEmailBatch('reminder', NOW, first.send)
    expect(first.to(addr)).toHaveLength(1)

    // A change that leaves the date alone keeps the claim, and so does the details
    // form writing back the same minute without the stored seconds.
    await sb.from('parties').update({ title: 'Batch Moved Party (renamed)' }).eq('id', party.id)
    const withSeconds = new Date(hoursFromNow(24).getTime() + 30_000)
    await sb.from('parties').update({ starts_at: withSeconds.toISOString() }).eq('id', party.id)
    const same = collector()
    await runEmailBatch('reminder', NOW, same.send)
    expect(same.to(addr)).toHaveLength(0)

    // Moved a week later: the reminder for the old date is forgotten (0045), so the
    // run the day before the new date sends one.
    const week = 7 * 24
    const { error } = await sb.from('parties').update({ starts_at: hoursFromNow(24 + week).toISOString() }).eq('id', party.id)
    expect(error).toBeNull()
    const later = collector()
    await runEmailBatch('reminder', hoursFromNow(week), later.send)
    expect(later.to(addr)).toHaveLength(1)
  })

  /** The party's reminder claims, with the date each one was for. */
  async function reminderClaims(partyId: string) {
    const { data, error } = await sb
      .from('email_sends')
      .select('id, party_starts_at')
      .eq('party_id', partyId)
      .eq('kind', 'reminder')
    if (error) throw new Error(error.message)
    return data ?? []
  }

  /** Reopens the date (as a reopened vote does), then sets it to `startsAt`. */
  async function reopenThenPick(partyId: string, startsAt: Date) {
    const reopened = await sb.from('parties').update({ starts_at: null }).eq('id', partyId)
    expect(reopened.error).toBeNull()
    const picked = await sb.from('parties').update({ starts_at: startsAt.toISOString() }).eq('id', partyId)
    expect(picked.error).toBeNull()
  }

  it('keeps the reminder when a reopened vote picks the date already reminded (0048)', async () => {
    const startsAt = hoursFromNow(24)
    const party = await makeParty(startsAt, 'Batch Repicked Party')
    const addr = address()
    await makeRsvp(party.id, 'yes', addr)

    const first = collector()
    await runEmailBatch('reminder', NOW, first.send)
    expect(first.to(addr)).toHaveLength(1)
    // The claim records the date the reminder was about.
    const [claim] = await reminderClaims(party.id)
    expect(new Date(claim.party_starts_at as string).getTime()).toBe(startsAt.getTime())

    // Reopened, then the same date picked again: not a move, so no second reminder.
    await reopenThenPick(party.id, startsAt)
    expect((await reminderClaims(party.id)).map((c) => c.id)).toEqual([claim.id])
    const again = collector()
    await runEmailBatch('reminder', NOW, again.send)
    expect(again.to(addr)).toHaveLength(0)
  })

  it('reminds again when a reopened vote picks a different date (0048)', async () => {
    const party = await makeParty(hoursFromNow(24), 'Batch Repicked Elsewhere Party')
    const addr = address()
    await makeRsvp(party.id, 'yes', addr)

    const first = collector()
    await runEmailBatch('reminder', NOW, first.send)
    expect(first.to(addr)).toHaveLength(1)

    const week = 7 * 24
    await reopenThenPick(party.id, hoursFromNow(24 + week))
    expect(await reminderClaims(party.id)).toHaveLength(0)
    const later = collector()
    await runEmailBatch('reminder', hoursFromNow(week), later.send)
    expect(later.to(addr)).toHaveLength(1)
  })

  it('clears a reminder claim that recorded no date on any move, even back to the same date (0048)', async () => {
    const startsAt = hoursFromNow(24)
    const party = await makeParty(startsAt, 'Batch Undated Claim Party')
    const addr = address()
    await makeRsvp(party.id, 'yes', addr)

    const first = collector()
    await runEmailBatch('reminder', NOW, first.send)
    expect(first.to(addr)).toHaveLength(1)

    // A claim made before 0048 recorded no date: nothing says which date it was for.
    const blanked = await sb
      .from('email_sends')
      .update({ party_starts_at: null })
      .eq('party_id', party.id)
      .eq('kind', 'reminder')
    expect(blanked.error).toBeNull()

    await reopenThenPick(party.id, startsAt)
    expect(await reminderClaims(party.id)).toHaveLength(0)
    const again = collector()
    await runEmailBatch('reminder', NOW, again.send)
    expect(again.to(addr)).toHaveLength(1)
  })

  it('ignores parties outside the window', async () => {
    const party = await makeParty(hoursFromNow(60), 'Batch Too Far Out Party')
    const addr = address()
    await makeRsvp(party.id, 'yes', addr)

    const mail = collector()
    await runEmailBatch('reminder', NOW, mail.send)
    expect(mail.to(addr)).toHaveLength(0)
  })

  it('does not remind a guest who said they cannot come', async () => {
    const party = await makeParty(hoursFromNow(20), 'Batch No Party')
    const addr = address()
    await makeRsvp(party.id, 'no', addr)

    const mail = collector()
    await runEmailBatch('reminder', NOW, mail.send)
    expect(mail.to(addr)).toHaveLength(0)
  })

  it('recaps everyone who left an address the day after, photo-first when there are photos', async () => {
    const party = await makeParty(hoursFromNow(-14), 'Batch Recap Party')
    const going = address()
    const couldNotCome = address()
    await makeRsvp(party.id, 'yes', going)
    await makeRsvp(party.id, 'no', couldNotCome) // still gets the recap: they want the photos
    await sb.from('photos').insert({
      party_id: party.id,
      image_url: `https://example.com/${rnd(6)}.jpg`,
      added_by_name: 'Someone',
    })

    const mail = collector()
    await runEmailBatch('recap', NOW, mail.send)

    expect(mail.to(going)).toHaveLength(1)
    expect(mail.to(couldNotCome)).toHaveLength(1)
    expect(mail.to(going)[0].subject).toBe('Photos are in: Batch Recap Party')
  })

  it('leads the recap with the recap itself when the party has no photos yet', async () => {
    const party = await makeParty(hoursFromNow(-20), 'Batch No Photos Party')
    const addr = address()
    await makeRsvp(party.id, 'yes', addr)

    const mail = collector()
    await runEmailBatch('recap', NOW, mail.send)
    expect(mail.to(addr)[0].subject).toBe('Recap: Batch No Photos Party')
    expect(mail.to(addr)[0].text).toMatch(/see who came/i)
  })

  it('does not recap a party whose page has not flipped to recap mode yet', async () => {
    // Started 8h ago: still inside the 12h recap grace, so the link would open the
    // live invite. It falls in the NEXT day's run instead.
    const party = await makeParty(hoursFromNow(-8), 'Batch Too Soon Party')
    const addr = address()
    await makeRsvp(party.id, 'yes', addr)

    const mail = collector()
    await runEmailBatch('recap', NOW, mail.send)
    expect(mail.to(addr)).toHaveLength(0)
  })

  it('does not promise "who came" when the host hid the guest list', async () => {
    const party = await makeParty(hoursFromNow(-20), 'Batch Hidden List Party')
    await sb.from('parties').update({ guest_list_visible: false }).eq('id', party.id)
    const addr = address()
    await makeRsvp(party.id, 'yes', addr)

    const mail = collector()
    await runEmailBatch('recap', NOW, mail.send)
    const [email] = mail.to(addr)
    expect(email.text).not.toMatch(/who came/i)
    expect(email.html).not.toMatch(/who came/i)
  })

  it('only mails confirmed addresses, and a shared address once', async () => {
    const party = await makeParty(hoursFromNow(24), 'Batch Consent Party')
    const shared = address()
    const unconfirmed = address()
    await makeRsvp(party.id, 'yes', shared)
    await makeRsvp(party.id, 'maybe', shared) // same guest, second device
    await makeRsvp(party.id, 'yes', unconfirmed, false)

    const mail = collector()
    await runEmailBatch('reminder', NOW, mail.send)
    expect(mail.to(shared)).toHaveLength(1)
    expect(mail.to(unconfirmed)).toHaveLength(0)
  })

  it('carries the unsubscribe link and one-click headers', async () => {
    const party = await makeParty(hoursFromNow(24), 'Batch Unsub Party')
    const addr = address()
    await makeRsvp(party.id, 'yes', addr)

    const mail = collector()
    await runEmailBatch('reminder', NOW, mail.send)
    const [email] = mail.to(addr)
    expect(email.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    expect(email.headers?.['List-Unsubscribe']).toContain('/api/email/unsubscribe?e=')
    expect(email.text).toContain('/unsubscribe?e=')
  })

  it('skips a suppressed address and keeps its claim (no retry storm)', async () => {
    const party = await makeParty(hoursFromNow(24), 'Batch Suppressed Party')
    const addr = address()
    const rsvp = await makeRsvp(party.id, 'yes', addr)
    await suppress(addr)

    const mail = collector()
    await runEmailBatch('reminder', NOW, mail.send)
    expect(mail.to(addr)).toHaveLength(0)
    const { data: rows } = await sb.from('email_sends').select('outcome').eq('rsvp_id', rsvp.id).eq('kind', 'reminder')
    expect(rows).toEqual([{ outcome: 'suppressed' }]) // kept, and marked as not sent
  })

  it('records on each claim whether the email went out', async () => {
    const party = await makeParty(hoursFromNow(24), 'Batch Outcome Party')
    const ok = await makeRsvp(party.id, 'yes', address())
    const bad = await makeRsvp(party.id, 'yes', address())
    const badAddr = (await sb.from('rsvps').select('reminder_email').eq('id', bad.id).single()).data!.reminder_email
    // Resend refusing one address: a failed send keeps its claim (no duplicate risk).
    await runEmailBatch('reminder', NOW, async (e) => e.to !== badAddr)

    const outcome = async (rsvpId: string) =>
      (await sb.from('email_sends').select('outcome').eq('rsvp_id', rsvpId).single()).data?.outcome
    expect(await outcome(ok.id)).toBe('sent')
    expect(await outcome(bad.id)).toBe('failed')
  })

  it('reads the whole window, a page at a time, with no fixed cap', async () => {
    const addrs = [address(), address(), address()]
    for (const [i, addr] of addrs.entries()) {
      const party = await makeParty(hoursFromNow(20 + i), `Batch Paged Party ${i}`)
      await makeRsvp(party.id, 'yes', addr)
    }
    const mail = collector()
    // One party per page: stopping after the first page would miss most of these.
    const result = await runEmailBatch('reminder', NOW, mail.send, { pageRows: 1 })
    for (const addr of addrs) expect(mail.to(addr)).toHaveLength(1)
    expect(result.parties).toBeGreaterThanOrEqual(3)
    expect(result.unreached).toBe(0)
  })

  it('stops at its time budget, claims nothing it did not reach, and reports it', async () => {
    const party = await makeParty(hoursFromNow(24), 'Batch Budget Party')
    const addr = address()
    const rsvp = await makeRsvp(party.id, 'yes', addr)
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const mail = collector()
      const result = await runEmailBatch('reminder', NOW, mail.send, { budgetMs: 0 })
      expect(mail.sent).toHaveLength(0)
      expect(result.unreached).toBe(result.parties)
      expect(result.parties).toBeGreaterThan(0)
      expect(quiet.mock.calls.some((c) => c[1] === 'cron' && /not reached within the time budget/.test(c[2]))).toBe(true)
    } finally {
      quiet.mockRestore()
    }
    const { count } = await sb.from('email_sends').select('id', { count: 'exact', head: true }).eq('rsvp_id', rsvp.id)
    expect(count).toBe(0) // a later run (or a manual re-trigger) can still send it

    const retry = collector()
    await runEmailBatch('reminder', NOW, retry.send)
    expect(retry.to(addr)).toHaveLength(1)
  })

  it('counts a party as unreached when the deadline passes inside it, and claims nothing further', async () => {
    const party = await makeParty(hoursFromNow(24), 'Mid-party Deadline Party')
    const addrs = [address(), address(), address()]
    const rsvps = []
    for (const a of addrs) rsvps.push(await makeRsvp(party.id, 'yes', a))
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      // Only this party's sends are slow, so the budget is spent inside it. The budget
      // is generous: it must outlast the scan of this run's earlier parties in the
      // window, or the deadline passes before it is reached (0 sends).
      const mail = collector()
      const slow = async (email: Email) => {
        if (addrs.includes(email.to)) await new Promise((r) => setTimeout(r, 5100))
        return mail.send(email)
      }
      const result = await runEmailBatch('reminder', NOW, slow, { budgetMs: 5000 })
      expect(addrs.flatMap((a) => mail.to(a))).toHaveLength(1)
      expect(result.unreached).toBeGreaterThan(0)
      expect(quiet.mock.calls.some((c) => c[1] === 'cron' && /not reached within the time budget/.test(c[2]))).toBe(true)
    } finally {
      quiet.mockRestore()
    }
    const claimed = async (rsvpId: string) =>
      (await sb.from('email_sends').select('id', { count: 'exact', head: true }).eq('rsvp_id', rsvpId)).count
    expect(await claimed(rsvps[0].id)).toBe(1)
    expect(await claimed(rsvps[1].id)).toBe(0)
    expect(await claimed(rsvps[2].id)).toBe(0)

    const retry = collector()
    await runEmailBatch('reminder', NOW, retry.send)
    expect(addrs.flatMap((a) => retry.to(a))).toHaveLength(2)
  }, 30_000)

  describe('when a per-party query fails', () => {
    afterEach(() => disarm())

    it('reports a failed rsvps query and counts the party as unreached, never as quiet', async () => {
      const party = await makeParty(hoursFromNow(24), 'Rsvps Fault Party')
      const addr = address()
      const rsvp = await makeRsvp(party.id, 'yes', addr)
      const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        faults.table = 'rsvps'
        const mail = collector()
        const result = await runEmailBatch('reminder', NOW, mail.send)
        disarm()
        expect(mail.to(addr)).toHaveLength(0)
        expect(result.unreached).toBeGreaterThan(0)
        expect(quiet.mock.calls.some((c) => c[1] === 'cron' && /rsvps/.test(c[2]))).toBe(true)
      } finally {
        quiet.mockRestore()
      }
      const { count } = await sb.from('email_sends').select('id', { count: 'exact', head: true }).eq('rsvp_id', rsvp.id)
      expect(count).toBe(0)
      const retry = collector()
      await runEmailBatch('reminder', NOW, retry.send)
      expect(retry.to(addr)).toHaveLength(1)
    })

    it('still sends, without the extras, when the claims query fails', async () => {
      const party = await makeParty(hoursFromNow(24), 'Claims Fault Party')
      const addr = address()
      const rsvp = await makeRsvp(party.id, 'yes', addr)
      await makeClaim(party.id, rsvp.guestToken, 'Ice', 2)
      const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        faults.table = 'claims'
        const mail = collector()
        await runEmailBatch('reminder', NOW, mail.send)
        disarm()
        expect(mail.to(addr)).toHaveLength(1)
        expect(mail.to(addr)[0].text).not.toContain('Ice')
        expect(quiet.mock.calls.some((c) => c[1] === 'cron' && /claims/.test(c[2]))).toBe(true)
      } finally {
        quiet.mockRestore()
      }
    })
  })

  // dedupeByEmail removes same-address duplicates within a run. Across runs (the
  // windows overlap by the hour of slack) the first run's RSVP can change its
  // status or address before the second, which would then mail the other RSVP at
  // the same address: the recipient_email key (0030) stops it. (A deleted RSVP
  // takes its claim with it — the cascade — so that case is not covered.)
  it('never mails one address twice for one party across runs, but does for two parties', async () => {
    const party = await makeParty(hoursFromNow(24), 'Shared Address Party')
    const addr = address()
    const first = await makeRsvp(party.id, 'yes', addr)
    await makeRsvp(party.id, 'yes', addr)
    const run1 = collector()
    await runEmailBatch('reminder', NOW, run1.send)
    expect(run1.to(addr)).toHaveLength(1)

    await sb.from('rsvps').update({ status: 'no' }).eq('id', first.id)
    const run2 = collector()
    await runEmailBatch('reminder', NOW, run2.send)
    expect(run2.to(addr)).toHaveLength(0)

    await sb.from('rsvps').update({ status: 'yes', reminder_email: address() }).eq('id', first.id)
    const run2b = collector()
    await runEmailBatch('reminder', NOW, run2b.send)
    expect(run2b.to(addr)).toHaveLength(0)

    const other = await makeParty(hoursFromNow(24), 'Other Party Same Address')
    await makeRsvp(other.id, 'yes', addr)
    const run3 = collector()
    await runEmailBatch('reminder', NOW, run3.send)
    expect(run3.to(addr)).toHaveLength(1)
  }, 30_000) // four batches, each scanning this run's parties in the window

  describe('when Resend refuses the send (a bad key, a rate limit, a used-up quota)', () => {
    it('releases the claims, counts them as deferred and warns, so a same-day re-run sends them', async () => {
      const party = await makeParty(hoursFromNow(24), 'Batch Refused Party')
      const addr = address()
      const rsvp = await makeRsvp(party.id, 'yes', addr)
      const claims = async () =>
        (await sb.from('email_sends').select('id', { count: 'exact', head: true }).eq('rsvp_id', rsvp.id)).count

      // reportWarning's console line is console.error.
      const warn = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const result = await runEmailBatch('reminder', NOW, async () => 'refused' as const)
        expect(result.deferred).toBeGreaterThan(0)
        expect(result.failed).toBe(0)
        expect(warn.mock.calls.some((c) => c[1] === 'cron' && /deferred/.test(String(c[2])))).toBe(true)
      } finally {
        vi.restoreAllMocks()
      }
      expect(await claims()).toBe(0) // released: nothing went out

      const retry = collector()
      await runEmailBatch('reminder', NOW, retry.send)
      expect(retry.to(addr)).toHaveLength(1)
      expect(await claims()).toBe(1)
    })

    it('keeps the claim of a send that may have gone out, counts it as failed and reports it', async () => {
      const party = await makeParty(hoursFromNow(24), 'Batch Unknown Party')
      const addr = address()
      const rsvp = await makeRsvp(party.id, 'yes', addr)
      const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const result = await runEmailBatch('reminder', NOW, async (e) => (e.to === addr ? ('unknown' as const) : true))
        expect(result.failed).toBeGreaterThan(0)
        expect(quiet.mock.calls.some((c) => c[1] === 'cron' && /failed/.test(String(c[2])))).toBe(true)
      } finally {
        quiet.mockRestore()
      }
      const { data } = await sb.from('email_sends').select('outcome').eq('rsvp_id', rsvp.id)
      expect(data).toEqual([{ outcome: 'failed' }])
      const retry = collector()
      await runEmailBatch('reminder', NOW, retry.send)
      expect(retry.to(addr)).toHaveLength(0) // no duplicate risk
    })
  })

  describe('when the guest-mail budget is exhausted', () => {
    afterEach(() => vi.unstubAllEnvs())

    it('releases the claim, so the next run sends it', async () => {
      const party = await makeParty(hoursFromNow(24), 'Batch Throttled Party')
      const addr = address()
      const rsvp = await makeRsvp(party.id, 'yes', addr)
      const claims = async () =>
        (await sb.from('email_sends').select('id', { count: 'exact', head: true }).eq('rsvp_id', rsvp.id)).count

      vi.stubEnv('GUEST_SCHEDULED_HOURLY_MAX', '0')
      const throttled = collector()
      const result = await runEmailBatch('reminder', NOW, throttled.send)
      expect(throttled.to(addr)).toHaveLength(0)
      expect(result.deferred).toBeGreaterThan(0)
      expect(await claims()).toBe(0) // released, not burned

      vi.unstubAllEnvs()
      const retry = collector()
      await runEmailBatch('reminder', NOW, retry.send)
      expect(retry.to(addr)).toHaveLength(1)
      expect(await claims()).toBe(1)
    })
  })

  it('keeps the endpoint shut without the cron secret', async () => {
    const previous = process.env.CRON_SECRET
    process.env.CRON_SECRET = 'test-secret'
    try {
      const noAuth = await GET(new Request('http://localhost/api/cron/emails?kind=reminder'))
      expect(noAuth.status).toBe(401)

      const wrong = await GET(
        new Request('http://localhost/api/cron/emails?kind=reminder', {
          headers: { authorization: 'Bearer nope' },
        }),
      )
      expect(wrong.status).toBe(401)

      // Same length as the real header, so only the bytes differ.
      const sameLength = await GET(
        new Request('http://localhost/api/cron/emails?kind=reminder', {
          headers: { authorization: 'Bearer test-secreX' },
        }),
      )
      expect(sameLength.status).toBe(401)
    } finally {
      if (previous === undefined) delete process.env.CRON_SECRET
      else process.env.CRON_SECRET = previous
    }
  })

  describe('when the batch itself fails', () => {
    afterEach(() => vi.unstubAllEnvs())

    it('answers 500 instead of throwing, for every kind', async () => {
      vi.stubEnv('CRON_SECRET', '')
      // supabaseServer() throws without a URL, so runEmailBatch fails before any send.
      vi.stubEnv('SUPABASE_URL', '')
      const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        for (const kind of ['reminder', 'recap', 'host_again']) {
          const res = await GET(new Request(`http://localhost/api/cron/emails?kind=${kind}`))
          expect(res.status).toBe(500)
          expect(await res.json()).toMatchObject({ error: 'batch failed' })
        }
        expect(quiet.mock.calls.some((c) => c[0] === '[%s] %s' && c[1] === 'cron' && c[2] === 'batch failed')).toBe(true)
      } finally {
        quiet.mockRestore()
      }
    })

    it('fails, rather than reporting a quiet day, when the parties query errors', async () => {
      // A rejected key: supabase-js RETURNS the 401 as an error instead of throwing,
      // which used to read as "0 parties" and an ok check-in.
      vi.stubEnv('SUPABASE_SECRET_KEY', 'sb_secret_not-a-real-key')
      await expect(runEmailBatch('reminder', NOW, collector().send)).rejects.toThrow(
        /parties query failed/,
      )
    })
  })

  it('rejects an unknown batch kind', async () => {
    const res = await GET(new Request('http://localhost/api/cron/emails?kind=everyone'))
    expect(res.status).toBe(400)
  })
})

// ---------------------------------------------------------------------------
// Host-again: one email per opted-in party, to its owner, 335 days after it started.
// ---------------------------------------------------------------------------

async function makeHost(): Promise<{ id: string; email: string }> {
  const email = `host-${rnd(10)}@example.com`
  const { data, error } = await sb.from('hosts').insert({ email }).select('id').single()
  if (error) throw new Error(error.message)
  made.hosts.push(data.id as string)
  return { id: data.id as string, email }
}

const daysAgo = (days: number, extraHours = 0) => new Date(NOW.getTime() - (days * 24 + extraHours) * 3600e3)
// Half a day inside the 25h window, so a test running across a second boundary can't
// fall out of it.
const hostAgainStart = () => daysAgo(HOST_AGAIN_DAYS, 12)

async function makeOwnedParty(
  ownerId: string | null,
  { remind = true, startsAt = hostAgainStart(), title = 'Host Again Party' } = {},
): Promise<{ id: string; slug: string }> {
  const slug = 'it' + rnd(8)
  const { data, error } = await sb
    .from('parties')
    .insert({
      guest_slug: slug,
      host_token: 'h' + rnd(24),
      title,
      starts_at: startsAt.toISOString(),
      owner_id: ownerId,
      remind_next_year: remind,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  made.parties.push(data.id as string)
  return { id: data.id as string, slug }
}

const hostAgainClaims = async (partyId: string) =>
  (
    await sb
      .from('email_sends')
      .select('id', { count: 'exact', head: true })
      .eq('party_id', partyId)
      .eq('kind', 'host_again')
  ).count

dbDescribe('host-again batch (cron)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('emails the owner of EVERY opted-in party in the window', async () => {
    // The regression test for 0023: under 0013's recipient index a host-again row (no
    // rsvp or announcement) collided with every other party's, so only
    // the first host-again email ever would have gone out.
    const a = await makeHost()
    const b = await makeHost()
    const partyA = await makeOwnedParty(a.id, { title: 'Lily’s 7th' })
    const partyB = await makeOwnedParty(b.id, { title: 'Office Christmas do' })

    const mail = collector()
    await runHostAgainBatch(NOW, mail.send)

    expect(mail.to(a.email)).toHaveLength(1)
    expect(mail.to(b.email)).toHaveLength(1)
    expect(mail.to(a.email)[0].subject).toContain('Lily’s 7th')
    expect(await hostAgainClaims(partyA.id)).toBe(1)
    expect(await hostAgainClaims(partyB.id)).toBe(1)
  })

  it('links to a pre-filled /create that withholds attribution, never a host link', async () => {
    const host = await makeHost()
    const party = await makeOwnedParty(host.id)
    const mail = collector()
    await runHostAgainBatch(NOW, mail.send)

    const [email] = mail.to(host.email)
    expect(email.text).toContain(`/create?from=${party.slug}&via=host_again`)
    expect(email.html).toContain(`/create?from=${party.slug}&amp;via=host_again`)
    expect(email.text).not.toContain('/host/')
    // It goes through sendGuestEmail, so it carries the unsubscribe footer.
    expect(email.headers?.['List-Unsubscribe']).toBeTruthy()
  })

  it('is idempotent: a re-run sends nothing new', async () => {
    const host = await makeHost()
    const party = await makeOwnedParty(host.id)

    const first = collector()
    await runHostAgainBatch(NOW, first.send)
    expect(first.to(host.email)).toHaveLength(1)

    const second = collector()
    const result = await runHostAgainBatch(NOW, second.send)
    expect(second.to(host.email)).toHaveLength(0)
    expect(result.skipped).toBeGreaterThan(0)
    expect(await hostAgainClaims(party.id)).toBe(1)
  })

  it('skips a party without the opt-in, without an owner, or outside the window', async () => {
    const notOptedIn = await makeHost()
    await makeOwnedParty(notOptedIn.id, { remind: false })
    const unowned = await makeOwnedParty(null)
    const tooRecent = await makeHost()
    await makeOwnedParty(tooRecent.id, { startsAt: daysAgo(HOST_AGAIN_DAYS - 2) })
    const tooOld = await makeHost()
    await makeOwnedParty(tooOld.id, { startsAt: daysAgo(HOST_AGAIN_DAYS + 3) })

    const mail = collector()
    await runHostAgainBatch(NOW, mail.send)

    expect(mail.to(notOptedIn.email)).toHaveLength(0)
    expect(mail.to(tooRecent.email)).toHaveLength(0)
    expect(mail.to(tooOld.email)).toHaveLength(0)
    expect(await hostAgainClaims(unowned.id)).toBe(0)
  })

  it('skips a party its owner has already hosted again', async () => {
    const host = await makeHost()
    const party = await makeOwnedParty(host.id)
    // What createParty logs for a remix of this party (remix_of is set for every remix).
    const { error } = await sb.from('events').insert({
      name: 'party_created',
      party_id: party.id, // any id: the check reads props.remix_of
      props: { remix_of: party.id, own_remix: true },
    })
    if (error) throw new Error(error.message)

    const mail = collector()
    await runHostAgainBatch(NOW, mail.send)
    expect(mail.to(host.email)).toHaveLength(0)
    expect(await hostAgainClaims(party.id)).toBe(0)
  })

  it("still emails the owner when only a guest has remixed the party", async () => {
    const host = await makeHost()
    const party = await makeOwnedParty(host.id)
    // A guest→host conversion: remix_of is logged for it too, but own_remix is false.
    const { error } = await sb.from('events').insert({
      name: 'party_created',
      props: { remix_of: party.id, own_remix: false, via: null },
    })
    if (error) throw new Error(error.message)

    const mail = collector()
    await runHostAgainBatch(NOW, mail.send)
    expect(mail.to(host.email)).toHaveLength(1)
    expect(await hostAgainClaims(party.id)).toBe(1)
  })

  it('still emails the owner when a guest has picked the party up (Your turn next)', async () => {
    const host = await makeHost()
    const party = await makeOwnedParty(host.id)
    // What createParty logs for an honoured pickup: a guest's remix, so own_remix is
    // false (the owner picking up their own party isn't honoured, and logs own_remix).
    const { error } = await sb.from('events').insert({
      name: 'party_created',
      props: { remix_of: party.id, own_remix: false, via: 'pass_on', is_origin_conversion: true },
    })
    if (error) throw new Error(error.message)

    const mail = collector()
    await runHostAgainBatch(NOW, mail.send)
    expect(mail.to(host.email)).toHaveLength(1)
    expect(await hostAgainClaims(party.id)).toBe(1)
  })

  it('honours the global unsubscribe list (and keeps the claim)', async () => {
    const host = await makeHost()
    const party = await makeOwnedParty(host.id)
    await suppress(host.email)

    const mail = collector()
    await runHostAgainBatch(NOW, mail.send)
    expect(mail.to(host.email)).toHaveLength(0)
    expect(await hostAgainClaims(party.id)).toBe(1)
  })

  describe('when the guest-mail budget is exhausted', () => {
    afterEach(() => vi.unstubAllEnvs())

    it('releases the claim, so the next run sends it', async () => {
      const host = await makeHost()
      const party = await makeOwnedParty(host.id)

      vi.stubEnv('GUEST_SCHEDULED_HOURLY_MAX', '0')
      const throttled = collector()
      const result = await runHostAgainBatch(NOW, throttled.send)
      expect(throttled.to(host.email)).toHaveLength(0)
      expect(result.deferred).toBeGreaterThan(0)
      expect(await hostAgainClaims(party.id)).toBe(0)

      vi.unstubAllEnvs()
      const retry = collector()
      await runHostAgainBatch(NOW, retry.send)
      expect(retry.to(host.email)).toHaveLength(1)
    })
  })

  it('runs on its own daily cron, not inside the recap run', async () => {
    // Each batch gets its own invocation and time budget (vercel.json).
    expect(vercelConfig.crons.map((c) => c.path)).toEqual(
      expect.arrayContaining(['reminder', 'recap', 'host_again'].map((k) => `/api/cron/emails?kind=${k}`)),
    )
    const host = await makeHost()
    const party = await makeOwnedParty(host.id)
    vi.stubEnv('CRON_SECRET', '')
    // The route reads the clock itself: freeze the date at this file's NOW.
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    try {
      const recap = await (await GET(new Request('http://localhost/api/cron/emails?kind=recap'))).json()
      expect(recap.kind).toBe('recap')
      expect(recap.host_again).toBeUndefined()
      expect(await hostAgainClaims(party.id)).toBe(0)

      const res = await GET(new Request('http://localhost/api/cron/emails?kind=host_again'))
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ kind: 'host_again', unreached: 0 })
      const { data: rows } = await sb.from('email_sends').select('outcome').eq('party_id', party.id).eq('kind', 'host_again')
      expect(rows).toEqual([{ outcome: 'sent' }])
    } finally {
      vi.useRealTimers()
      vi.unstubAllEnvs()
    }
  })
})

dbDescribe('email_sends claim keys after 0023', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  const claim = (row: Record<string, unknown>) => sb.from('email_sends').insert(row).select('id').single()

  it('keeps every existing kind deduplicated, and host-again one per party', async () => {
    const party = await makeParty(hoursFromNow(24), 'Claim Key Party')
    const other = await makeParty(hoursFromNow(24), 'Claim Key Other Party')
    const rsvp = await makeRsvp(party.id, 'yes', address())
    const { data: ann, error: annErr } = await sb
      .from('announcements')
      .insert({ party_id: party.id, body: 'Parking is round the back' })
      .select('id')
      .single()
    if (annErr) throw new Error(annErr.message)

    for (const kind of ['reminder', 'recap']) {
      expect((await claim({ party_id: party.id, rsvp_id: rsvp.id, kind })).error).toBeNull()
      expect((await claim({ party_id: party.id, rsvp_id: rsvp.id, kind })).error?.code).toBe('23505')
    }
    const announcement = { party_id: party.id, rsvp_id: rsvp.id, kind: 'announcement', announcement_id: ann.id }
    expect((await claim(announcement)).error).toBeNull()
    expect((await claim(announcement)).error?.code).toBe('23505')

    expect((await claim({ party_id: party.id, kind: 'host_again' })).error).toBeNull()
    expect((await claim({ party_id: party.id, kind: 'host_again' })).error?.code).toBe('23505')
    expect((await claim({ party_id: other.id, kind: 'host_again' })).error).toBeNull()
  })
})
