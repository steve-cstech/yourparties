import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { png } from '../helpers/images'
import { folderNames } from '../helpers/image-set'

// Regression tests for the 2026-11-21 security check: one block per finding fixed.
// Runs against the real local Supabase; self-skips without the secret key.

const h = vi.hoisted(() => ({ jar: new Map<string, string>(), ip: '198.51.100.1' }))
vi.mock('next/server', async (orig) => ({
  ...(await orig<typeof import('next/server')>()),
  after: (fn: () => unknown) => void fn(),
}))
vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))

import { submitRsvp } from '@/actions/rsvp'
import { recordCtaClick, recordGuestShare, recordRecapShare, recordShare } from '@/actions/track'
import { createSession } from '@/lib/host-auth'
import { guestCookieName } from '@/lib/identity'
import { GUEST_TOKEN_PATTERN, newAuthToken, newGuestToken } from '@/lib/tokens'
import { MAX_NEW_RSVPS_PER_IP_PER_PARTY, MAX_RSVPS_PER_PARTY } from '@/lib/validation'
import { confirmGuestEmailToken, hashConfirmToken } from '@/lib/email-consent'
import { removeCover, setCover } from '@/lib/ops/host'
import { COVER_BUCKET, bucketPathFromUrl } from '@/lib/storage'
import { imageObjectPaths } from '@/lib/image-variants'
import { rateLimit } from '@/lib/rate-limit'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient
let ipCounter = 1

async function makeParty(fields: Record<string, unknown> = {}) {
  const slug = 'sf' + rnd(8)
  const hostToken = newAuthToken()
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: hostToken, title: 'Security Fixes', ...fields })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, slug, hostToken }
}
const form = (fields: Record<string, string | Blob>) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}
const rsvp = (slug: string, name = 'Sam') => submitRsvp(form({ slug, status: 'yes', party_size: '1', guest_name: name }))
const asNewGuest = (slug: string) => {
  const t = newGuestToken()
  h.jar.set(guestCookieName(slug), t)
  return t
}
const events = async (partyId: string) =>
  ((await sb.from('events').select('name, props').eq('party_id', partyId)).data ?? []) as {
    name: string
    props: Record<string, unknown>
  }[]

dbDescribe('security check fixes', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  beforeEach(() => {
    h.jar.clear()
    h.ip = `198.51.100.${(ipCounter++ % 250) + 1}`
  })

  describe('1. a planted guest cookie is never an identity', () => {
    it('nothing is ever written under a cookie someone else chose', async () => {
      const p = await makeParty()
      const planted = 'attacker-chosen-value'
      h.jar.set(guestCookieName(p.slug), planted)
      // Treated as no cookie: refused (the next page load mints a real one).
      expect(await rsvp(p.slug)).toEqual({ ok: false, error: 'We lost your session. Refresh the page and try again.' })
      expect((await sb.from('rsvps').select('id').eq('party_id', p.id)).data).toEqual([])

      const real = asNewGuest(p.slug)
      expect(real).toMatch(GUEST_TOKEN_PATTERN)
      expect(await rsvp(p.slug)).toEqual({ ok: true })
      const { data } = await sb.from('rsvps').select('guest_token').eq('party_id', p.id)
      expect(data).toEqual([{ guest_token: real }])
    })
  })

  describe('2. tracking stores only short strings', () => {
    it('a list (or object) where a string belongs logs nothing', async () => {
      const p = await makeParty()
      asNewGuest(p.slug)
      const junk = Array.from({ length: 40 }, () => 'x'.repeat(100_000)) as unknown as string
      await recordCtaClick(p.slug, junk)
      await recordGuestShare(p.slug, { big: 'x'.repeat(100_000) } as unknown as string)
      await recordRecapShare(p.slug, 'y'.repeat(41))
      await recordCtaClick([p.slug] as unknown as string, 'hero')
      expect(await events(p.id)).toEqual([])

      await recordCtaClick(p.slug, 'hero')
      expect(await events(p.id)).toEqual([{ name: 'cta_clicked', props: { surface: 'hero' } }])
    })

    it('the database refuses oversized props or guest tokens on new rows', async () => {
      const p = await makeParty()
      const big = await sb.from('events').insert({ name: 'cta_clicked', party_id: p.id, props: { s: 'x'.repeat(9000) } })
      expect(big.error?.code).toBe('23514')
      const longToken = await sb.from('events').insert({ name: 'cta_clicked', party_id: p.id, guest_token: 'g'.repeat(65), props: {} })
      expect(longToken.error?.code).toBe('23514')
      const ok = await sb.from('events').insert({ name: 'cta_clicked', party_id: p.id, guest_token: newGuestToken(), props: { surface: 'hero' } })
      expect(ok.error).toBeNull()
    })
  })

  describe('host shares count from both dashboards', () => {
    const makeHost = async () => {
      const { data, error } = await sb.from('hosts').insert({ email: `sf-${rnd()}@example.com` }).select('id').single()
      if (error) throw new Error(error.message)
      return data.id as string
    }
    const shares = async (partyId: string) => (await events(partyId)).filter((e) => e.name === 'link_shared')

    it("the signed-in owner's dashboard (no host link) logs the share", async () => {
      const owner = await makeHost()
      const p = await makeParty({ owner_id: owner })
      h.jar.set('yp_session', await createSession(owner))
      await recordShare('', 'qr', p.slug)
      expect(await shares(p.id)).toEqual([{ name: 'link_shared', props: { channel: 'qr', surface: 'host' } }])
    })

    it('a session that does not own the party, or no session, logs nothing', async () => {
      const owner = await makeHost()
      const p = await makeParty({ owner_id: owner })
      const unowned = await makeParty()
      await recordShare('', 'qr', p.slug)
      h.jar.set('yp_session', await createSession(await makeHost()))
      await recordShare('', 'qr', p.slug)
      await recordShare('', 'qr', unowned.slug)
      await recordShare('', 'qr', 'not a slug!')
      expect(await shares(p.id)).toEqual([])
      expect(await shares(unowned.id)).toEqual([])
    })

    it('the host link still decides alone, with or without the slug', async () => {
      const p = await makeParty()
      const other = await makeParty()
      await recordShare(p.hostToken, 'copy')
      await recordShare(p.hostToken, 'qr', p.slug)
      expect((await shares(p.id)).map((e) => e.props.channel).sort()).toEqual(['copy', 'qr'])
      // A wrong link isn't rescued by anything else.
      await recordShare('wrong-token', 'copy', other.slug)
      expect(await shares(other.id)).toEqual([])
    })

    it("the surface is 'pass_on' for a pass-on share and 'host' for any other string", async () => {
      const p = await makeParty()
      await recordShare(p.hostToken, 'copy', p.slug, 'pass_on')
      expect(await shares(p.id)).toEqual([{ name: 'link_shared', props: { channel: 'copy', surface: 'pass_on' } }])
      const q = await makeParty()
      await recordShare(q.hostToken, 'copy', q.slug, 'guest<script>')
      await recordShare(q.hostToken, 'qr', q.slug, 'x'.repeat(5000))
      expect((await shares(q.id)).map((e) => e.props)).toEqual(
        expect.arrayContaining([
          { channel: 'copy', surface: 'host' },
          { channel: 'qr', surface: 'host' },
        ]),
      )
      expect(await shares(q.id)).toHaveLength(2)
    })
  })

  describe('4. RSVPs are capped per party and per address', () => {
    it('refuses a new reply once the party is full, but an existing guest can still change theirs', async () => {
      const p = await makeParty()
      const mine = asNewGuest(p.slug)
      expect(await rsvp(p.slug, 'Me')).toEqual({ ok: true })
      const rows = Array.from({ length: MAX_RSVPS_PER_PARTY - 1 }, (_, i) => ({
        party_id: p.id,
        guest_token: newGuestToken(),
        guest_name: `G${i}`,
        status: 'yes',
        party_size: 1,
      }))
      expect((await sb.from('rsvps').insert(rows)).error).toBeNull()

      asNewGuest(p.slug)
      h.ip = '198.51.100.251'
      expect(await rsvp(p.slug, 'Late')).toEqual({ ok: false, error: 'This party has reached its limit of replies.' })

      h.jar.set(guestCookieName(p.slug), mine)
      expect(await submitRsvp(form({ slug: p.slug, status: 'no', party_size: '1', guest_name: 'Me' }))).toEqual({ ok: true })
      const { count } = await sb.from('rsvps').select('id', { count: 'exact', head: true }).eq('party_id', p.id)
      expect(count).toBe(MAX_RSVPS_PER_PARTY)
    })

    it('one address can add only so many new replies to one party a day', async () => {
      const p = await makeParty()
      const other = await makeParty()
      h.ip = '198.51.100.252'
      // Spend all but the last two of the address's budget directly (a hundred real
      // replies in a row is too slow under the full suite), then the action spends the rest.
      for (let i = 0; i < MAX_NEW_RSVPS_PER_IP_PER_PARTY - 2; i++) {
        await rateLimit(`rsvp-new:${p.id}:${h.ip}`, MAX_NEW_RSVPS_PER_IP_PER_PARTY, 24 * 60 * 60 * 1000)
      }
      for (let i = 0; i < 2; i++) {
        asNewGuest(p.slug)
        expect(await rsvp(p.slug, `G${i}`)).toEqual({ ok: true })
      }
      asNewGuest(p.slug)
      expect(await rsvp(p.slug, 'One more')).toEqual({ ok: false, error: 'Too many replies from here for this party today.' })
      // A different party has its own budget.
      asNewGuest(other.slug)
      expect(await rsvp(other.slug, 'Elsewhere')).toEqual({ ok: true })
    })
  })

  describe('6. overlapping cover writes leave no unreferenced files', () => {
    const ctx = (p: { id: string; slug: string; hostToken: string }) => ({
      partyId: p.id,
      slug: p.slug,
      hostToken: p.hostToken,
      signedInHost: async () => null,
    })
    // Whatever the interleaving, the bucket must hold exactly the set the row names.
    const expectOnlyTheRowsSet = async (partyId: string) => {
      const { data } = await sb.from('parties').select('cover_image_url').eq('id', partyId).single()
      const path = bucketPathFromUrl(data!.cover_image_url as string | null, COVER_BUCKET)
      const want = path ? imageObjectPaths(path, 'cover').map((x) => x.slice(partyId.length + 1)).sort() : []
      expect(await folderNames(sb, COVER_BUCKET, partyId)).toEqual(want)
    }

    it('three uploads at once', async () => {
      const p = await makeParty()
      const results = await Promise.all([1, 2, 3].map(async () => setCover(ctx(p), await png())))
      expect(results.filter((r) => r.ok).length).toBeGreaterThanOrEqual(1)
      for (const r of results.filter((r) => !r.ok)) {
        expect(r).toEqual({ ok: false, error: 'The cover was changed at the same moment. Refresh and try again.' })
      }
      await expectOnlyTheRowsSet(p.id)
    })

    it('an upload racing a remove', async () => {
      const p = await makeParty()
      expect(await setCover(ctx(p), await png())).toEqual({ ok: true })
      const [set, removed] = await Promise.all([setCover(ctx(p), await png()), removeCover(ctx(p))])
      await expectOnlyTheRowsSet(p.id)
      // Either may land first (setCover reads the row only after its re-encode, so the
      // remove can finish before that read), so the answers are checked against the
      // row, not against one ordering.
      const { data } = await sb.from('parties').select('cover_image_url').eq('id', p.id).single()
      const cover = data!.cover_image_url
      // A cover left can only be the upload's; none left means the remove took it.
      if (cover) expect(set).toEqual({ ok: true })
      else expect(removed).toEqual({ ok: true })
      // A refused remove is the "changed" answer, and leaves the upload's cover.
      if (!removed.ok) {
        expect(removed).toEqual({ ok: false, error: 'The cover was changed at the same moment. Refresh and try again.' })
        expect(cover).toBeTruthy()
      }
    })

  })

  describe('7. a confirmation belongs to the address it was sent to', () => {
    it('a racing save that swaps the address alone leaves nothing confirmable', async () => {
      const p = await makeParty()
      const attackerLink = newAuthToken()
      // State after the attacker's save: their own address, with a fresh link to it.
      const { data: row } = await sb
        .from('rsvps')
        .insert({
          party_id: p.id,
          guest_token: newGuestToken(),
          guest_name: 'Sam',
          status: 'yes',
          reminder_email: 'attacker@example.com',
          reminder_email_token_hash: hashConfirmToken(attackerLink),
          reminder_email_confirm_sent_at: new Date().toISOString(),
        })
        .select('id')
        .single()
      // The racing save that read a stale row writes the victim's address alone.
      await sb.from('rsvps').update({ reminder_email: 'victim@example.com' }).eq('id', row!.id)

      expect(await confirmGuestEmailToken('rsvp', attackerLink)).toEqual({ ok: false, reason: 'invalid' })
      const { data: after } = await sb
        .from('rsvps')
        .select('reminder_email, reminder_email_confirmed_at, reminder_email_token_hash, reminder_email_confirm_sent_at')
        .eq('id', row!.id)
        .single()
      expect(after).toEqual({
        reminder_email: 'victim@example.com',
        reminder_email_confirmed_at: null,
        reminder_email_token_hash: null,
        reminder_email_confirm_sent_at: null,
      })
    })

    it('an address change that writes its own fresh link keeps it', async () => {
      const p = await makeParty()
      const { data: row } = await sb
        .from('rsvps')
        .insert({ party_id: p.id, guest_token: newGuestToken(), guest_name: 'Sam', status: 'yes', reminder_email: 'a@example.com' })
        .select('id')
        .single()
      const link = newAuthToken()
      await sb
        .from('rsvps')
        .update({
          reminder_email: 'b@example.com',
          reminder_email_token_hash: hashConfirmToken(link),
          reminder_email_confirm_sent_at: new Date().toISOString(),
        })
        .eq('id', row!.id)
      const res = await confirmGuestEmailToken('rsvp', link)
      expect(res.ok).toBe(true)
    })
  })
})
