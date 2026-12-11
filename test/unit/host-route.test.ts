import { beforeEach, describe, expect, it, vi } from 'vitest'
import { revalidatePath } from 'next/cache'
import { revalidateHost } from '@/lib/ops/host'
import { hostOpRoute } from '@/lib/ops/host-route'

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/ops/host', () => ({ revalidateHost: vi.fn() }))
vi.mock('@/lib/app-api', async (orig) => ({
  ...(await orig<typeof import('@/lib/app-api')>()),
  appHostGuard: vi.fn(async (_req: Request, slug: string) => ({ ok: true, slug, hostToken: 'T', partyId: 'P' })),
}))

const ctx = { params: Promise.resolve({ slug: 'abc' }) }
const post = (body?: unknown, type = 'application/json') =>
  new Request('http://x/api/app/v1/parties/abc/y', {
    method: 'POST',
    headers: { 'content-type': type },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

beforeEach(() => vi.clearAllMocks())

describe('hostOpRoute', () => {
  it('passes normalised fields and the derived party id to the op, then revalidates', async () => {
    const op = vi.fn(async () => ({ ok: true as const }))
    const res = await hostOpRoute(op, ['title', 'vibe'])(post({ title: ' x ', vibe: '' }), ctx)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(op).toHaveBeenCalledWith(
      { partyId: 'P', slug: 'abc', hostToken: 'T', signedInHost: expect.any(Function) },
      { title: 'x', vibe: undefined },
    )
    expect(revalidateHost).toHaveBeenCalledWith('abc', 'T')
  })

  it('maps an op refusal to 400 rejected with its message', async () => {
    const op = vi.fn(async () => ({ ok: false as const, error: 'Nope.' }))
    const res = await hostOpRoute(op, ['title'])(post({ title: 'x' }), ctx)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'rejected', message: 'Nope.' })
    expect(revalidateHost).not.toHaveBeenCalled()
  })

  it('refuses an unknown body key by name', async () => {
    const op = vi.fn(async () => ({ ok: true as const }))
    const res = await hostOpRoute(op, ['title'])(post({ nope: 'x' }), ctx)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('invalid_request')
    expect(body.issues).toEqual([{ field: '(body)', message: 'Unrecognized key: "nope"' }])
    expect(op).not.toHaveBeenCalled()
  })

  it('a body route with no body is 415; a no-body route ignores a body', async () => {
    const op = vi.fn(async () => ({ ok: true as const }))
    const noBody = new Request('http://x/y', { method: 'POST' })
    expect((await hostOpRoute(op, ['title'])(noBody, ctx)).status).toBe(415)
    const res = await hostOpRoute(op, [])(post({ junk: 1 }, 'text/plain'), ctx)
    expect(res.status).toBe(200)
    expect(op).toHaveBeenCalledWith(expect.anything(), {})
  })

  it('revalidate: guest calls revalidatePath for /p/abc only', async () => {
    const op = vi.fn(async () => ({ ok: true as const }))
    await hostOpRoute(op, [], { revalidate: 'guest' })(post(), ctx)
    expect(revalidatePath).toHaveBeenCalledTimes(1)
    expect(revalidatePath).toHaveBeenCalledWith('/p/abc')
    expect(revalidateHost).not.toHaveBeenCalled()
  })
})
