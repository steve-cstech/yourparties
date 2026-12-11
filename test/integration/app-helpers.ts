import { describe } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { newGuestSlug, newHostToken } from '@/lib/tokens'

// Shared by the app API's integration tests (not a .test.ts, so Vitest doesn't run
// it). Everything runs against the real local Supabase and self-skips without the
// secret key. The route handlers are called directly with a Request.
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY

export const dbDescribe = SECRET ? describe : describe.skip
export const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

export const sb: SupabaseClient = createClient(URL, SECRET ?? 'unset', { auth: { persistSession: false } })

export async function newHost(): Promise<{ id: string; email: string }> {
  const { data, error } = await sb.from('hosts').insert({ email: `app${rnd(10)}@example.com` }).select('id, email').single()
  if (error) throw error
  return data as { id: string; email: string }
}

export async function newParty(
  ownerId: string | null = null,
  extra: { template_key?: string; kind?: string; starts_at?: string } = {},
): Promise<{ id: string; slug: string; token: string }> {
  const slug = newGuestSlug()
  const token = newHostToken()
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: token, title: 'App test party', owner_id: ownerId, ...extra })
    .select('id')
    .single()
  if (error) throw error
  return { id: data.id as string, slug, token }
}

export function request(path: string, opts: { method?: string; headers?: Record<string, string>; body?: unknown } = {}): Request {
  const headers: Record<string, string> = { ...opts.headers }
  if (opts.body !== undefined) headers['content-type'] = 'application/json'
  return new Request(`http://localhost${path}`, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
}

export const bearer = (session: string) => ({ authorization: `Bearer ${session}` })
export const ctx = undefined as never
// The context a [slug] route handler receives.
export const slugCtx = (slug: string) => ({ params: Promise.resolve({ slug }) }) as never

export async function partyBySlug(slug: string) {
  const { data, error } = await sb.from('parties').select('*').eq('guest_slug', slug).single()
  if (error) throw error
  return data
}

export async function itemsOf(partyId: string) {
  const { data, error } = await sb.from('items').select('*').eq('party_id', partyId).order('sort')
  if (error) throw error
  return data ?? []
}

export async function eventsOf(partyId: string) {
  const { data, error } = await sb.from('events').select('*').eq('party_id', partyId).order('created_at')
  if (error) throw error
  return data ?? []
}
