import { describe, it, expect, beforeAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { EmailLinkRequiredError, signInWithIdentity, type SocialIdentity } from '@/lib/social-auth'
import { consumeLoginToken, createLoginToken } from '@/lib/host-auth'

// Runs against the real local Supabase; self-skips without the secret key.
// The account-linking policy is the security-critical decision of social
// sign-in, so every row of the policy table gets its own test.
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

// signInWithIdentity expects the same normalised shape the verify functions
// produce: lowercase email, sub as the provider account id.
const identity = (provider: 'google' | 'apple', over: Partial<SocialIdentity> = {}): SocialIdentity => ({
  provider,
  providerAccountId: (provider === 'google' ? 'g-' : 'a-') + rnd(12),
  email: `host${rnd(8)}@example.com`,
  emailVerified: true,
  mayJoinExisting: true,
  mayCreate: true,
  name: null,
  ...over,
})

const countIdentities = async (match: { provider?: string; provider_account_id?: string; host_id?: string }) => {
  let q = sb.from('host_identities').select('id', { count: 'exact', head: true })
  if (match.provider) q = q.eq('provider', match.provider)
  if (match.provider_account_id) q = q.eq('provider_account_id', match.provider_account_id)
  if (match.host_id) q = q.eq('host_id', match.host_id)
  const { count } = await q
  return count ?? 0
}

dbDescribe('social sign-in: the account-linking policy', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('creates a host + identity on first sign-in, then reuses both on repeat', async () => {
    const id = identity('google')
    const first = await signInWithIdentity(id)
    const second = await signInWithIdentity(id)
    expect(second.id).toBe(first.id)
    expect(second.email).toBe(id.email)
    expect(await countIdentities({ provider_account_id: id.providerAccountId })).toBe(1)
  })

  it('links the account the magic link would use (same verified email)', async () => {
    const addr = `host${rnd(8)}@example.com`
    const magic = await consumeLoginToken(await createLoginToken(addr, null))
    const social = await signInWithIdentity(identity('google', { email: addr }))
    expect(social.id).toBe(magic?.host.id)
  })

  it('Google for an address it does not run may neither create an account nor join one', async () => {
    const addr = `host${rnd(8)}@oldjob.example.com`
    const magic = await consumeLoginToken(await createLoginToken(addr, null))
    const stranger = identity('google', { email: addr, mayJoinExisting: false, mayCreate: false })
    await expect(signInWithIdentity(stranger)).rejects.toMatchObject({ reason: 'not_authority' })
    expect(await countIdentities({ provider_account_id: stranger.providerAccountId })).toBe(0)
    expect(magic?.host.id).toBeTruthy()

    // A fresh address: no account is made either, so nobody can claim one first.
    const fresh = identity('google', { email: `host${rnd(8)}@oldjob.example.com`, mayJoinExisting: false, mayCreate: false })
    await expect(signInWithIdentity(fresh)).rejects.toBeInstanceOf(EmailLinkRequiredError)
    expect((await sb.from('hosts').select('id').eq('email', fresh.email!)).data).toEqual([])
  })

  it('Apple for an address it does not run may create an account but not join one', async () => {
    const addr = `host${rnd(8)}@oldjob.example.com`
    const magic = await consumeLoginToken(await createLoginToken(addr, null))
    const stranger = identity('apple', { email: addr, mayJoinExisting: false, mayCreate: true })
    await expect(signInWithIdentity(stranger)).rejects.toMatchObject({ reason: 'existing' })
    expect(await countIdentities({ provider_account_id: stranger.providerAccountId })).toBe(0)

    const fresh = identity('apple', { email: `host${rnd(8)}@oldjob.example.com`, mayJoinExisting: false, mayCreate: true })
    const created = await signInWithIdentity(fresh)
    expect(created.email).toBe(fresh.email)
    expect((await signInWithIdentity(fresh)).id).toBe(created.id)
    expect(magic?.host.id).not.toBe(created.id)
  })

  it('lets google + apple with the same email share one host account', async () => {
    const addr = `host${rnd(8)}@example.com`
    const g = await signInWithIdentity(identity('google', { email: addr }))
    const a = await signInWithIdentity(identity('apple', { email: addr }))
    expect(a.id).toBe(g.id)
    expect(await countIdentities({ host_id: g.id })).toBe(2)
  })

  it('treats an Apple hidden-email relay address as its own account', async () => {
    const real = `host${rnd(8)}@example.com`
    const relay = `${rnd(12)}@privaterelay.appleid.com`
    const g = await signInWithIdentity(identity('google', { email: real }))
    const a = await signInWithIdentity(identity('apple', { email: relay }))
    expect(a.id).not.toBe(g.id)
    expect(a.email).toBe(relay)
  })

  it('never re-keys an existing identity when the provider email changes', async () => {
    const id = identity('google')
    const first = await signInWithIdentity(id)
    const moved = await signInWithIdentity({ ...id, email: `host${rnd(8)}@example.com` })
    expect(moved.id).toBe(first.id)
    expect(moved.email).toBe(id.email) // hosts.email was NOT rewritten
  })

  it('refuses an unverified or missing email when no identity exists', async () => {
    await expect(signInWithIdentity(identity('google', { emailVerified: false }))).rejects.toThrow()
    await expect(signInWithIdentity(identity('apple', { email: null }))).rejects.toThrow()
  })

  it('still signs in a KNOWN identity even when its email arrives unverified', async () => {
    const id = identity('google')
    const first = await signInWithIdentity(id)
    const again = await signInWithIdentity({ ...id, emailVerified: false })
    expect(again.id).toBe(first.id)
  })

  it('lets only one of two concurrent first sign-ins link the identity', async () => {
    const id = identity('apple')
    const [a, b] = await Promise.all([signInWithIdentity(id), signInWithIdentity(id)])
    expect(a.id).toBe(b.id)
    expect(await countIdentities({ provider_account_id: id.providerAccountId })).toBe(1)
  })

  it('snapshots the one-shot Apple name onto the identity', async () => {
    const id = identity('apple', { name: 'Ann Lee' })
    const host = await signInWithIdentity(id)
    const { data } = await sb
      .from('host_identities')
      .select('name')
      .eq('host_id', host.id)
      .eq('provider', 'apple')
      .single()
    expect(data?.name).toBe('Ann Lee')
  })

  it('deletes identities with their host (cascade)', async () => {
    const id = identity('google')
    const host = await signInWithIdentity(id)
    await sb.from('hosts').delete().eq('id', host.id)
    expect(await countIdentities({ provider_account_id: id.providerAccountId })).toBe(0)
  })
})

dbDescribe('events CHECK extension (0015)', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('accepts the host sign-in names and rejects a bogus one', async () => {
    const { error } = await sb
      .from('events')
      .insert({ name: 'host_signed_in', props: { method: 'email' } })
    expect(error).toBeNull()
    const { error: failed } = await sb
      .from('events')
      .insert({ name: 'host_signin_failed', props: { method: 'google' } })
    expect(failed).toBeNull()
    const { error: bogus } = await sb.from('events').insert({ name: 'social_bogus' })
    expect(bogus).toBeTruthy()
  })
})
