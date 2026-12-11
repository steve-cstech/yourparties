import { describe, it, expect, beforeAll, vi } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// "Find the date" on the web's read surfaces, against the real local Supabase
// (self-skips without the secret key): a party whose date waits on its guests' vote
// says "Date to be decided" in the share preview, offers no calendar file and
// carries no startDate in its Event JSON-LD; and a refused list of dates on /create
// comes back with its own message, not the generic one.
//
// next/headers is a per-test cookie jar and client IP and redirect() throws its URL:
// the code's inputs and outputs, nothing it decides.

const h = vi.hoisted(() => {
  class Redirect extends Error {
    constructor(public url: string) {
      super('redirect ' + url)
    }
  }
  return { jar: new Map<string, string>(), ip: '198.51.100.77', Redirect }
})

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new h.Redirect(url)
  },
  notFound: () => {
    throw new Error('notFound')
  },
}))
vi.mock('next/headers', async () => (await import('../helpers/next-headers')).nextHeaders(h))

import { createParty } from '@/actions/create-party'
import { generateMetadata } from '@/app/p/[slug]/page'
import { GET as calendarGet } from '@/app/p/[slug]/calendar.ics/route'
import { awaitingDateVote, getPartyPublic } from '@/lib/parties'
import { partyJsonLd } from '@/lib/json-ld'
import { newGuestSlug, newHostToken } from '@/lib/tokens'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip

let sb: SupabaseClient
const DAY = 24 * 3600e3
const ahead = (days: number) => new Date(Date.now() + days * DAY).toISOString()

async function makeParty(fields: Record<string, unknown> = {}, options: string[] = []) {
  const slug = newGuestSlug()
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: newHostToken(), title: 'Date Web Party', location_text: 'The Pub', ...fields })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  if (options.length) {
    const { error: optError } = await sb.from('date_options').insert(options.map((s) => ({ party_id: data.id, starts_at: s })))
    if (optError) throw new Error(optError.message)
  }
  return { id: data.id as string, slug }
}

const params = (slug: string) => ({ params: Promise.resolve({ slug }) })

dbDescribe('Find the date on the web’s read surfaces', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('awaitingDateVote: only a dateless party that offered dates', async () => {
    const voting = await makeParty({}, [ahead(5), ahead(9)])
    const dated = await makeParty({ starts_at: ahead(5) }, [ahead(5), ahead(9)])
    const plain = await makeParty()
    expect(await awaitingDateVote({ id: voting.id, starts_at: null })).toBe(true)
    expect(await awaitingDateVote({ id: dated.id, starts_at: ahead(5) })).toBe(false)
    expect(await awaitingDateVote({ id: plain.id, starts_at: null })).toBe(false)
  })

  it('the share preview says the date is to be decided while the vote is on', async () => {
    const voting = await makeParty({}, [ahead(5), ahead(9)])
    const meta = await generateMetadata(params(voting.slug))
    expect(meta.description).toMatch(/^Date to be decided\./)
    expect(meta.openGraph?.description).toBe(meta.description)
    expect(meta.robots).toEqual({ index: false, follow: false })

    const dated = await makeParty({ starts_at: ahead(5) })
    expect((await generateMetadata(params(dated.slug))).description).toBe(
      'RSVP, claim what to bring and add to the playlist. No account needed.',
    )
  })

  it('offers no calendar file until a date is picked, then does', async () => {
    const voting = await makeParty({}, [ahead(5), ahead(9)])
    const res = await calendarGet(new Request('http://x.test'), params(voting.slug))
    expect(res.status).toBe(404)

    await sb.from('parties').update({ starts_at: ahead(5) }).eq('id', voting.id)
    const picked = await calendarGet(new Request('http://x.test'), params(voting.slug))
    expect(picked.status).toBe(200)
    expect(await picked.text()).toContain('BEGIN:VEVENT')
  })

  it('the Event JSON-LD carries no startDate while the date is open', async () => {
    const voting = await makeParty({}, [ahead(5), ahead(9)])
    const party = await getPartyPublic(voting.slug)
    const ld = JSON.parse(partyJsonLd(party!, 'https://x.test/p/' + voting.slug))
    expect(ld).not.toHaveProperty('startDate')
    expect(ld.name).toBe('Date Web Party')
  })

  it('a refused list of dates comes back to /create with its own error', async () => {
    const fd = new FormData()
    fd.set('title', 'Vote night')
    fd.set('template_key', 'custom')
    fd.set('date_options', '2020-01-01T19:00,2020-01-02T19:00')
    const err = await createParty(fd).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(h.Redirect)
    expect((err as InstanceType<typeof h.Redirect>).url).toMatch(/^\/create\?error=dates/)

    // Anything else wrong with the form keeps the generic message.
    const bad = new FormData()
    bad.set('title', '')
    bad.set('template_key', 'custom')
    const other = await createParty(bad).catch((e: unknown) => e)
    expect((other as InstanceType<typeof h.Redirect>).url).toMatch(/^\/create\?error=invalid/)
  })
})
