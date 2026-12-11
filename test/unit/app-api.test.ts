import { describe, expect, it } from 'vitest'
import { AppApiError, appRoute, bearerToken, hostTokenHeader, readJson, readMultipart } from '@/lib/app-api'
import { isAppSecret } from '@/lib/app-auth'
import { appExchangeInput } from '@/lib/validation'
import { newAuthToken, newHostToken } from '@/lib/tokens'

const req = (headers: Record<string, string> = {}, body?: string) =>
  new Request('http://localhost/api/app/v1/test', { method: body === undefined ? 'GET' : 'POST', headers, body })

const json = (body: unknown, headers: Record<string, string> = {}) =>
  req({ 'content-type': 'application/json', ...headers }, JSON.stringify(body))

async function thrown(p: Promise<unknown> | (() => unknown)): Promise<AppApiError> {
  try {
    await (typeof p === 'function' ? p() : p)
  } catch (e) {
    if (e instanceof AppApiError) return e
    throw e
  }
  throw new Error('expected an AppApiError')
}

describe('app secrets on the wire', () => {
  it('accepts exactly what newAuthToken and newHostToken mint', () => {
    expect(isAppSecret(newAuthToken())).toBe(true)
    expect(isAppSecret(newHostToken())).toBe(true)
    expect(isAppSecret(newAuthToken() + 'a')).toBe(false)
    expect(isAppSecret(newAuthToken().slice(1) + '/')).toBe(false)
    expect(isAppSecret(undefined)).toBe(false)
  })
})

describe('capability headers are checked before any lookup', () => {
  const token = newAuthToken()

  it('reads a Bearer session, and is null without one', () => {
    expect(bearerToken(req({ authorization: `Bearer ${token}` }))).toBe(token)
    expect(bearerToken(req())).toBeNull()
  })

  it('refuses a malformed Authorization header with a 401', async () => {
    for (const header of [token, `Basic ${token}`, `Bearer ${token}x`, 'Bearer ' + 'a'.repeat(5000)]) {
      const e = await thrown(() => bearerToken(req({ authorization: header })))
      expect(e.status).toBe(401)
    }
  })

  it('reads an X-Host-Token, and refuses a malformed one with a 401', async () => {
    expect(hostTokenHeader(req({ 'x-host-token': token }))).toBe(token)
    expect(hostTokenHeader(req())).toBeNull()
    expect((await thrown(() => hostTokenHeader(req({ 'x-host-token': 'not-a-token' })))).status).toBe(401)
  })
})

describe('readJson', () => {
  const body = { code: newAuthToken(), verifier: newAuthToken() }

  it('parses a strict schema', async () => {
    expect(await readJson(json(body), appExchangeInput)).toEqual(body)
  })

  it('refuses a body that is not JSON-typed with a 415', async () => {
    expect((await thrown(readJson(req({ 'content-type': 'text/plain' }, JSON.stringify(body)), appExchangeInput))).status).toBe(415)
  })

  it('refuses an oversized body with a 413, by Content-Length or by reading', async () => {
    expect((await thrown(readJson(json(body, { 'content-length': '999999' }), appExchangeInput))).status).toBe(413)
    expect((await thrown(readJson(json({ ...body, pad: 'x'.repeat(100) }), appExchangeInput, 50))).status).toBe(413)
  })

  it('refuses bad JSON, an unknown key and a malformed code with a 400', async () => {
    expect((await thrown(readJson(req({ 'content-type': 'application/json' }, '{'), appExchangeInput))).code).toBe('invalid_json')
    const unknown = await thrown(readJson(json({ ...body, from: 'x' }), appExchangeInput))
    expect(unknown.status).toBe(400)
    expect(unknown.extra.issues?.length).toBeGreaterThan(0)
    expect((await thrown(readJson(json({ ...body, code: 'short' }), appExchangeInput))).status).toBe(400)
  })
})

describe('appRoute', () => {
  it('turns an AppApiError into its JSON response, uncached', async () => {
    const handler = appRoute(async () => {
      throw new AppApiError(403, 'forbidden', "You can't manage this party.")
    })
    const res = await handler(req(), {})
    expect(res.status).toBe(403)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ error: 'forbidden', message: "You can't manage this party." })
  })

  it('never echoes an unexpected error', async () => {
    const handler = appRoute(async () => {
      throw new Error('duplicate key value violates unique constraint "hosts_email_key"')
    })
    const res = await handler(req(), {})
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(text).not.toContain('duplicate key')
    expect(JSON.parse(text).error).toBe('server_error')
  })
})

describe('readMultipart', () => {
  it('refuses a JSON content type with 415', async () => {
    const e = await thrown(readMultipart(json({})))
    expect([e.status, e.code]).toEqual([415, 'unsupported_media_type'])
  })

  it('refuses a content-length over the max with 413 naming the 4 MB cap', async () => {
    const e = await thrown(readMultipart(req({ 'content-type': 'multipart/form-data; boundary=x', 'content-length': '9999999' }, 'x')))
    expect([e.status, e.code, e.message]).toEqual([413, 'too_large', 'Image is too large (max 4 MB).'])
  })

  it('reads a multipart body, and a broken one is 400', async () => {
    const fd = new FormData()
    fd.set('cover', 'x')
    const ok = await readMultipart(new Request('http://localhost/x', { method: 'POST', body: fd }))
    expect(ok.get('cover')).toBe('x')
    const e = await thrown(readMultipart(req({ 'content-type': 'multipart/form-data; boundary=x' }, 'garbage')))
    expect(e.status).toBe(400)
  })
})
