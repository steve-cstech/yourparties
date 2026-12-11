import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { GET as preview } from '@/app/p/[slug]/host/[hostToken]/preview/route'
import { newGuestSlug, newHostToken } from '@/lib/tokens'

// The app's "See what guests see": the host link in, the host cookie set, then the
// guest page. A wrong link sets nothing, so it can't plant a host cookie that would
// hide a real guest from the funnel.
const URL_ = process.env.SUPABASE_URL
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip

let sb: SupabaseClient
const made: string[] = []

async function makeParty() {
  const slug = newGuestSlug()
  const hostToken = newHostToken()
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: hostToken, title: 'Preview IT' })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  made.push(data.id as string)
  return { id: data.id as string, slug, hostToken }
}

const call = (slug: string, hostToken: string) =>
  preview(new NextRequest(`http://localhost:3000/p/${slug}/host/${hostToken}/preview`), {
    params: Promise.resolve({ slug, hostToken }),
  })

dbDescribe('guest page preview for the host', () => {
  beforeAll(() => {
    sb = createClient(URL_ as string, SECRET as string, { auth: { persistSession: false } })
  })
  afterAll(async () => {
    if (made.length) await sb.from('parties').delete().in('id', made)
  })

  it('sets the host cookie and sends the host to the guest page', async () => {
    const p = await makeParty()
    const res = await call(p.slug, p.hostToken)
    expect(res.status).toBe(303)
    // On the host the request came in on, where the cookie lands.
    expect(res.headers.get('location')).toBe(`http://localhost:3000/p/${p.slug}`)
    const cookie = res.cookies.get(`yp_host_${p.id}`)
    expect(cookie?.value).toBe(p.hostToken)
    expect(cookie?.httpOnly).toBe(true)
    expect(cookie?.path).toBe('/')
  })

  it("refuses a wrong link, or another party's, and sets nothing", async () => {
    const a = await makeParty()
    const b = await makeParty()
    for (const res of [await call(a.slug, newHostToken()), await call(a.slug, b.hostToken)]) {
      expect(res.status).toBe(404)
      expect(res.headers.get('set-cookie')).toBeNull()
    }
  })

  it('refuses an unknown party', async () => {
    const res = await call(newGuestSlug(), newHostToken())
    expect(res.status).toBe(404)
    expect(res.headers.get('set-cookie')).toBeNull()
  })
})
