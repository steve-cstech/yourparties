import { describe, it, expect, beforeAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { setRemindNextYear, isOriginHost, getRemixOrigin } from '@/lib/parties'
import { hostSetRemindNextYear } from '@/actions/host'

// Runs against the real local Supabase; self-skips without the secret key.
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

async function makeHost(): Promise<{ id: string; email: string }> {
  const email = `host-${rnd(10)}@example.com`
  const { data, error } = await sb.from('hosts').insert({ email }).select('id').single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, email }
}

async function makeParty(ownerId: string | null, { dated = true } = {}) {
  const slug = 'it' + rnd(8)
  const hostToken = 'h' + rnd(24)
  const { data, error } = await sb
    .from('parties')
    .insert({
      guest_slug: slug,
      host_token: hostToken,
      title: 'Repeat Party',
      owner_id: ownerId,
      starts_at: dated ? new Date().toISOString() : null,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, slug, hostToken }
}

const remindFlag = async (partyId: string) =>
  (await sb.from('parties').select('remind_next_year').eq('id', partyId).single()).data?.remind_next_year

dbDescribe('remind me next year: the owner consents, nobody else', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it("lets the signed-in owner switch it on and off", async () => {
    const owner = await makeHost()
    const party = await makeParty(owner.id)
    expect(await remindFlag(party.id)).toBe(false) // off by default

    expect(await setRemindNextYear(party.id, owner.id, true)).toBe(true)
    expect(await remindFlag(party.id)).toBe(true)
    expect(await setRemindNextYear(party.id, owner.id, false)).toBe(true)
    expect(await remindFlag(party.id)).toBe(false)
  })

  it("refuses another account's party", async () => {
    const owner = await makeHost()
    const stranger = await makeHost()
    const party = await makeParty(owner.id)
    expect(await setRemindNextYear(party.id, stranger.id, true)).toBe(false)
    expect(await remindFlag(party.id)).toBe(false)
  })

  it('refuses an unowned party, even for a signed-in host', async () => {
    const someone = await makeHost()
    const party = await makeParty(null)
    expect(await setRemindNextYear(party.id, someone.id, true)).toBe(false)
    expect(await remindFlag(party.id)).toBe(false)
  })

  it('refuses a party with no date (nothing to count 11 months from)', async () => {
    const owner = await makeHost()
    const party = await makeParty(owner.id, { dated: false })
    expect(await setRemindNextYear(party.id, owner.id, true)).toBe(false)
  })

  it('refuses a valid host link with no owner session', async () => {
    // The forwarded-link case: hostGuard passes on the link, but the email would go to
    // the owner's address, so the link alone must not opt it in. (The test runner has
    // no session cookie, so getSignedInHost() is null here, exactly as for a co-host.)
    const owner = await makeHost()
    const party = await makeParty(owner.id)
    const fd = new FormData()
    fd.set('slug', party.slug)
    fd.set('host_token', party.hostToken)
    fd.set('remind_next_year', 'true')

    // The link itself is valid (hostGuard passes); it's the missing session that refuses.
    const res = await hostSetRemindNextYear(fd)
    expect(res).toEqual({ ok: false, error: 'Sign in to the account this party is saved to first.' })
    expect(await remindFlag(party.id)).toBe(false)
  })
})

dbDescribe('isOriginHost: whose remix is it', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('is the signed-in owner, and nobody else without the host cookie', async () => {
    const owner = await makeHost()
    const stranger = await makeHost()
    const party = await makeParty(owner.id)
    const origin = await getRemixOrigin(party.slug)
    expect(origin).not.toBeNull()

    expect(await isOriginHost(origin!, { id: owner.id, email: owner.email })).toBe(true)
    expect(await isOriginHost(origin!, { id: stranger.id, email: stranger.email })).toBe(false)
    expect(await isOriginHost(origin!, null)).toBe(false)
  })

  it('never treats an unowned party as anyone’s by session', async () => {
    const someone = await makeHost()
    const party = await makeParty(null)
    const origin = await getRemixOrigin(party.slug)
    expect(await isOriginHost(origin!, { id: someone.id, email: someone.email })).toBe(false)
  })
})

dbDescribe('admin_metrics: host-again conversions', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  const metrics = async () => {
    const { data, error } = await sb.rpc('admin_metrics')
    if (error) throw new Error(error.message)
    return data as { host_again_sent: number; host_again_converted: number }
  }
  // What createParty logs: by default the host's own click from the email.
  const remixOf = (
    partyId: string,
    createdAt?: string,
    props: Record<string, unknown> = { via: 'host_again', own_remix: false },
  ) =>
    sb.from('events').insert({
      name: 'party_created',
      props: { remix_of: partyId, ...props },
      ...(createdAt ? { created_at: createdAt } : {}),
    })

  it('counts a send followed by a remix of that party, and not a remix made before it', async () => {
    const owner = await makeHost()
    const converted = await makeParty(owner.id)
    const earlier = await makeParty(owner.id)
    const before = await metrics()

    await remixOf(earlier.id, new Date(Date.now() - 3600e3).toISOString()) // before the email
    for (const p of [converted, earlier]) {
      const { error } = await sb.from('email_sends').insert({ party_id: p.id, kind: 'host_again' })
      if (error) throw new Error(error.message)
    }
    await remixOf(converted.id)
    // A guest remixing `earlier` after the send is a guest conversion, not the host
    // coming back: it must not count either.
    await remixOf(earlier.id, undefined, { own_remix: false, via: null })

    // The counters are global and test files run in parallel (the cron tests send
    // host-again mail too), so `sent` is a lower bound. Nothing else creates a
    // conversion, so that delta is exact: `earlier` must not count.
    const after = await metrics()
    expect(after.host_again_sent - before.host_again_sent).toBeGreaterThanOrEqual(2)
    expect(after.host_again_converted - before.host_again_converted).toBe(1)
  })

  it('counts only emails that went out, not claims held back by an unsubscribe or a failure (0026)', async () => {
    const owner = await makeHost()
    const delivered = await makeParty(owner.id)
    const heldBack = await makeParty(owner.id)
    const failed = await makeParty(owner.id)
    const before = await metrics()

    for (const [p, outcome] of [[delivered, 'sent'], [heldBack, 'suppressed'], [failed, 'failed']] as const) {
      const { error } = await sb.from('email_sends').insert({ party_id: p.id, kind: 'host_again', outcome })
      if (error) throw new Error(error.message)
      await remixOf(p.id) // the host comes back for all three
    }

    // Conversions are exact (nothing else in parallel creates one): only the email that
    // went out can have converted anyone.
    const after = await metrics()
    expect(after.host_again_converted - before.host_again_converted).toBe(1)
    expect(after.host_again_sent - before.host_again_sent).toBeGreaterThanOrEqual(1)
  })
})
