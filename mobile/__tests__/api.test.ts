import { ApiError, createApi } from '../src/api'

type Call = { url: string; init: RequestInit }

function fakeFetch(status: number, body: unknown, calls: Call[] = []): typeof fetch {
  return (async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return new Response(body === undefined ? null : JSON.stringify(body), { status })
  }) as typeof fetch
}

const SESSION = 's'.repeat(43)
const HOST_TOKEN = 'h'.repeat(43)

test('sends capabilities as headers and JSON bodies to /api/app/v1', async () => {
  const calls: Call[] = []
  const api = createApi('https://example.test', fakeFetch(200, { ok: true, alreadySaved: false }, calls))
  await api.attach(SESSION, { slug: 'abcdefghij', hostToken: HOST_TOKEN })
  expect(calls[0].url).toBe('https://example.test/api/app/v1/me/attach')
  expect(calls[0].init.method).toBe('POST')
  expect(calls[0].init.headers).toEqual({
    accept: 'application/json',
    'content-type': 'application/json',
    authorization: `Bearer ${SESSION}`,
    'x-host-token': HOST_TOKEN,
  })
  expect(JSON.parse(String(calls[0].init.body))).toEqual({ slug: 'abcdefghij' })
})

test('sends no credentials it was not given, and no cookies option', async () => {
  const calls: Call[] = []
  await createApi('https://example.test', fakeFetch(200, { minAppVersion: '0.1.0' }, calls)).config()
  expect(calls[0].init.headers).toEqual({ accept: 'application/json' })
  expect(calls[0].init).not.toHaveProperty('credentials')
})

test('deleting the account sends the typed confirmation', async () => {
  const calls: Call[] = []
  await createApi('https://example.test', fakeFetch(200, { ok: true }, calls)).deleteAccount(SESSION)
  expect(calls[0].init.method).toBe('DELETE')
  expect(JSON.parse(String(calls[0].init.body))).toEqual({ confirm: 'DELETE' })
})

test("turns the server's error body into an ApiError with its code and message", async () => {
  const api = createApi('https://example.test', fakeFetch(401, { error: 'session_expired', message: 'Please sign in again.' }))
  await expect(api.me(SESSION)).rejects.toMatchObject({ status: 401, code: 'session_expired', message: 'Please sign in again.' })
})

test('a session_expired for a sent bearer tells the session hook before throwing', async () => {
  const api = createApi('https://example.test', fakeFetch(401, { error: 'session_expired', message: 'x' }))
  const onExpired = jest.fn().mockResolvedValue(undefined)
  const off = api.onSessionExpired(onExpired)
  await expect(api.me(SESSION)).rejects.toMatchObject({ code: 'session_expired' })
  expect(onExpired).toHaveBeenCalledWith(SESSION)
  // Without a bearer there is nothing to expire.
  await expect(api.partyByLink(HOST_TOKEN)).rejects.toMatchObject({ code: 'session_expired' })
  expect(onExpired).toHaveBeenCalledTimes(1)
  off()
  await expect(api.me(SESSION)).rejects.toBeInstanceOf(ApiError)
  expect(onExpired).toHaveBeenCalledTimes(1)
})

test('other 401s and 403s leave the session hook alone', async () => {
  for (const [status, error] of [
    [401, 'invalid_host_link'],
    [403, 'forbidden'],
  ] as const) {
    const api = createApi('https://example.test', fakeFetch(status, { error, message: 'x' }))
    const onExpired = jest.fn()
    api.onSessionExpired(onExpired)
    await expect(api.hostView('abcdefghij', { session: SESSION, hostToken: HOST_TOKEN })).rejects.toBeInstanceOf(ApiError)
    expect(onExpired).not.toHaveBeenCalled()
  }
})

test('falls back to a generic message when the error body is not JSON', async () => {
  const api = createApi('https://example.test', (async () => new Response('<html>', { status: 502 })) as typeof fetch)
  await expect(api.me(SESSION)).rejects.toMatchObject({ status: 502, code: 'server_error' })
})

test('reports a network failure as an ApiError, not a raw TypeError', async () => {
  const api = createApi('https://example.test', (async () => {
    throw new TypeError('Network request failed')
  }) as typeof fetch)
  const err = await api.config().catch((e: unknown) => e)
  expect(err).toBeInstanceOf(ApiError)
  expect(err).toMatchObject({ status: 0, code: 'network' })
})
