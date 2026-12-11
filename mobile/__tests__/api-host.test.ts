import { ApiError, createApi } from '../src/api'

type Call = { url: string; init: RequestInit }

function fakeFetch(status: number, body: unknown, calls: Call[] = []): typeof fetch {
  return (async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), { status })
  }) as typeof fetch
}

const SESSION = 's'.repeat(43)
const HOST_TOKEN = 'h'.repeat(43)
const BASE = 'https://example.test'
const SLUG = 'abcdefghij'
const mk = (status: number, body: unknown, calls: Call[] = []) => createApi(BASE, fakeFetch(status, body, calls))

test('createParty posts the form-shaped body with the capability it is given', async () => {
  const input = { title: 'Pizza night', template_key: 'house_party' as const }
  const calls: Call[] = []
  await mk(201, {}, calls).createParty(input, { session: SESSION })
  expect(calls[0].url).toBe(`${BASE}/api/app/v1/parties`)
  expect(calls[0].init.method).toBe('POST')
  expect(calls[0].init.headers).toEqual({
    accept: 'application/json',
    'content-type': 'application/json',
    authorization: `Bearer ${SESSION}`,
  })
  expect(JSON.parse(String(calls[0].init.body))).toEqual(input)
  await mk(201, {}, calls).createParty(input, { session: SESSION, hostToken: HOST_TOKEN })
  expect(calls[1].init.headers).toMatchObject({ authorization: `Bearer ${SESSION}`, 'x-host-token': HOST_TOKEN })
})

test('hostView sends the held link and the session when both are given', async () => {
  const calls: Call[] = []
  await mk(200, {}, calls).hostView(SLUG, { session: SESSION, hostToken: HOST_TOKEN })
  expect(calls[0].url).toBe(`${BASE}/api/app/v1/parties/${SLUG}/host`)
  expect(calls[0].init.method).toBe('GET')
  expect(calls[0].init.headers).toEqual({
    accept: 'application/json',
    authorization: `Bearer ${SESSION}`,
    'x-host-token': HOST_TOKEN,
  })
  expect(calls[0].init.body).toBeUndefined()
})

test('hostOp posts string fields to the op path and drops undefined', async () => {
  const calls: Call[] = []
  await mk(200, { ok: true }, calls).hostOp(SLUG, 'items', { name: 'Ice', qty_needed: '2', icon: undefined }, { hostToken: HOST_TOKEN })
  expect(calls[0].url).toBe(`${BASE}/api/app/v1/parties/${SLUG}/host/items`)
  expect(JSON.parse(String(calls[0].init.body))).toEqual({ name: 'Ice', qty_needed: '2' })
})

test('share posts the channel', async () => {
  const calls: Call[] = []
  await mk(200, { ok: true }, calls).share(SLUG, 'whatsapp', { hostToken: HOST_TOKEN })
  expect(calls[0].url).toBe(`${BASE}/api/app/v1/parties/${SLUG}/share`)
  expect(JSON.parse(String(calls[0].init.body))).toEqual({ channel: 'whatsapp' })
})

test('share marks the "Pass it on" message with its surface, and sends none otherwise', async () => {
  const calls: Call[] = []
  await mk(200, { ok: true }, calls).share(SLUG, 'share_sheet', { hostToken: HOST_TOKEN }, 'pass_on')
  expect(JSON.parse(String(calls[0].init.body))).toEqual({ channel: 'share_sheet', surface: 'pass_on' })
  // An older server's strict schema refuses an unknown key, so the plain share stays as it was.
  await mk(200, { ok: true }, calls).share(SLUG, 'copy', { hostToken: HOST_TOKEN })
  expect(JSON.parse(String(calls[1].init.body))).toEqual({ channel: 'copy' })
})

test.each([
  ['pass-on', { pass_on: 'true' }],
  ['show-on-previous', { show_on_previous: 'false' }],
  ['next-party/hide', { next_slug: 'nextpartyab' }],
] as const)('the "Your turn next" op %s posts its string fields', async (op, fields) => {
  const calls: Call[] = []
  await mk(200, { ok: true }, calls).hostOp(SLUG, op, fields, { hostToken: HOST_TOKEN })
  expect(calls[0].url).toBe(`${BASE}/api/app/v1/parties/${SLUG}/host/${op}`)
  expect(JSON.parse(String(calls[0].init.body))).toEqual(fields)
})

test.each([
  ['dates', { starts_at: '2026-12-12T19:00' }],
  ['dates/remove', { option_id: '00000000-0000-4000-8000-000000000001' }],
  ['dates/pick', { option_id: '00000000-0000-4000-8000-000000000001' }],
  ['dates/reopen', {}],
  ['guests/remove', { vote_id: '00000000-0000-4000-8000-000000000002' }],
] as const)('the "Find the date" op %s posts its string fields', async (op, fields) => {
  const calls: Call[] = []
  await mk(200, { ok: true }, calls).hostOp(SLUG, op, fields, { hostToken: HOST_TOKEN })
  expect(calls[0].url).toBe(`${BASE}/api/app/v1/parties/${SLUG}/host/${op}`)
  expect(JSON.parse(String(calls[0].init.body))).toEqual(fields)
})

test('createParty sends the dates to vote on as one comma-joined string', async () => {
  const calls: Call[] = []
  const input = { title: 'When suits?', template_key: 'custom' as const, date_options: '2026-12-12T19:00,2026-12-19T19:00' }
  await mk(201, {}, calls).createParty(input, {})
  expect(JSON.parse(String(calls[0].init.body))).toEqual(input)
})

test('next-party/hide returns the server notice', async () => {
  const notice = 'Removed. Passing it on is now off, so nobody else can pick it up until you switch it back on.'
  const res = await mk(200, { ok: true, notice }).hostOp(SLUG, 'next-party/hide', { next_slug: 'nextpartyab' }, { hostToken: HOST_TOKEN })
  expect(res).toEqual({ ok: true, notice })
})

test('deleteParty sends DELETE with no body', async () => {
  const calls: Call[] = []
  await mk(200, { ok: true }, calls).deleteParty(SLUG, { session: SESSION })
  expect(calls[0].url).toBe(`${BASE}/api/app/v1/parties/${SLUG}`)
  expect(calls[0].init.method).toBe('DELETE')
  expect(calls[0].init.body).toBeUndefined()
})

const COVER_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9])
const coverFile = () => ({
  uri: 'file:///c.jpg',
  name: 'cover.jpg',
  type: 'image/jpeg' as const,
  bytes: async () => COVER_BYTES,
})

test('setCover sends multipart with no hand-set content-type', async () => {
  const calls: Call[] = []
  await mk(200, { ok: true }, calls).setCover(SLUG, coverFile(), { hostToken: HOST_TOKEN })
  expect(calls[0].url).toBe(`${BASE}/api/app/v1/parties/${SLUG}/host/cover`)
  expect(calls[0].init.method).toBe('POST')
  expect(calls[0].init.body).toBeInstanceOf(FormData)
  expect(Object.keys(calls[0].init.headers as object)).not.toContain('content-type')
  expect((calls[0].init.body as FormData).getAll('cover')).toHaveLength(1)
})

// The app's global fetch is expo/fetch (SDK 58), which builds the multipart body
// with convertFormDataAsync. It accepts a string, a Blob or something with
// bytes(), and throws on React Native's bare {uri, name, type}, which the app
// then reports as "Couldn't reach YourParties". The fake fetch above never runs
// that conversion, so this test does, on the FormData setCover actually sends.
test('the cover form survives expo/fetch multipart encoding with the JPEG bytes, name and type', async () => {
  // On the phone, FormData is React Native's, patched by Expo's runtime.
  const RNFormData = jest.requireActual('react-native/Libraries/Network/FormData').default
  jest.requireActual('expo/src/winter/FormData').installFormDataPatch(RNFormData)
  const { convertFormDataAsync } = jest.requireActual('expo/src/winter/fetch/convertFormData')
  const original = global.FormData
  global.FormData = RNFormData
  const calls: Call[] = []
  try {
    await mk(200, { ok: true }, calls).setCover(SLUG, coverFile(), { hostToken: HOST_TOKEN })
  } finally {
    global.FormData = original
  }
  const { body, boundary } = await convertFormDataAsync(calls[0].init.body as FormData, 'BOUNDARY')
  expect(boundary).toBe('BOUNDARY')
  const bytes = body as Uint8Array
  const text = Buffer.from(bytes).toString('latin1')
  expect(text).toContain('content-disposition: form-data; name="cover"; filename="cover.jpg"\r\n')
  expect(text).toContain('content-type: image/jpeg\r\n')
  expect(Buffer.from(bytes).includes(Buffer.from(COVER_BYTES))).toBe(true)
})

test("expo/fetch refuses React Native's bare {uri, name, type} file shape (why the cover carries bytes)", async () => {
  const RNFormData = jest.requireActual('react-native/Libraries/Network/FormData').default
  jest.requireActual('expo/src/winter/FormData').installFormDataPatch(RNFormData)
  const { convertFormDataAsync } = jest.requireActual('expo/src/winter/fetch/convertFormData')
  const form = new RNFormData()
  form.append('cover', { uri: 'file:///c.jpg', name: 'cover.jpg', type: 'image/jpeg' })
  await expect(convertFormDataAsync(form)).rejects.toThrow('Unsupported FormDataPart implementation')
})

test('setCover turns a non-JSON 413 into the readable size message', async () => {
  const err = await mk(413, '<html>').setCover(SLUG, coverFile(), {}).catch((e) => e)
  expect(err).toBeInstanceOf(ApiError)
  expect(err).toMatchObject({ status: 413, code: 'too_large', message: 'Image is too large (max 4 MB).' })
})

test('partyByLink sends only the host token', async () => {
  const calls: Call[] = []
  await mk(200, {}, calls).partyByLink(HOST_TOKEN)
  expect(calls[0].url).toBe(`${BASE}/api/app/v1/parties/by-link`)
  expect(calls[0].init.headers).toEqual({ accept: 'application/json', 'x-host-token': HOST_TOKEN })
})

test("a rejected op surfaces the server's message", async () => {
  const message = 'Enter the total as a number, e.g. 40 or 40.50.'
  await expect(
    mk(400, { error: 'rejected', message }).hostOp(SLUG, 'payment', { cost_total: 'x' }, { hostToken: HOST_TOKEN }),
  ).rejects.toMatchObject({ status: 400, code: 'rejected', message })
})

test('guests/remove returns the server notice', async () => {
  const calls: Call[] = []
  const res = await mk(200, { ok: true, notice: 'Removed.' }, calls).hostOp(SLUG, 'guests/remove', { rsvp_id: 'r1' }, { hostToken: HOST_TOKEN })
  expect(calls[0].url).toBe(`${BASE}/api/app/v1/parties/${SLUG}/host/guests/remove`)
  expect(res).toEqual({ ok: true, notice: 'Removed.' })
})

test('report posts the reason, detail and photo to the host report route', async () => {
  const calls: Call[] = []
  await mk(200, { ok: true }, calls).report(SLUG, { reason: 'harassment', detail: 'Guest: Sam', photo_id: 'p1' }, { hostToken: HOST_TOKEN })
  expect(calls[0].url).toBe(`${BASE}/api/app/v1/parties/${SLUG}/host/report`)
  expect(calls[0].init.method).toBe('POST')
  expect((calls[0].init.headers as Record<string, string>)['x-host-token']).toBe(HOST_TOKEN)
  expect(JSON.parse(String(calls[0].init.body))).toEqual({ reason: 'harassment', detail: 'Guest: Sam', photo_id: 'p1' })
})

test('registerDevice posts and setDeviceEnabled patches, with the session only', async () => {
  const calls: Call[] = []
  const api = mk(200, { enabled: true }, calls)
  const t = 'ExponentPushToken[abc]'
  expect(await api.registerDevice(SESSION, { expo_push_token: t, platform: 'ios' })).toEqual({ enabled: true })
  await api.setDeviceEnabled(SESSION, { expo_push_token: t, enabled: false })
  expect(calls.map((c) => [c.url, c.init.method])).toEqual([
    [`${BASE}/api/app/v1/devices`, 'POST'],
    [`${BASE}/api/app/v1/devices`, 'PATCH'],
  ])
  expect(calls[0].init.headers).toEqual({
    accept: 'application/json',
    'content-type': 'application/json',
    authorization: `Bearer ${SESSION}`,
  })
  expect(JSON.parse(String(calls[1].init.body))).toEqual({ expo_push_token: t, enabled: false })
})

// The backstop under the screens' own check: no party call goes out for an address
// outside the server's slug shape, so a crafted one can't steer the sign-in elsewhere.
test.each(['../me', 'a/b', 'abc?x=1', 'abc#x', '', 'a'.repeat(41), 'abc%2F..'])(
  'a malformed party address %p is refused before any request goes out',
  async (slug) => {
    const calls: Call[] = []
    const api = mk(200, {}, calls)
    const cap = { session: SESSION, hostToken: HOST_TOKEN }
    const pending = [
      api.hostView(slug, cap),
      api.deleteParty(slug, cap),
      api.share(slug, 'copy', cap),
      api.hostOp(slug, 'songs/delete', { song_id: 'x' }, cap),
      api.report(slug, { reason: 'spam' }, cap),
    ]
    for (const p of pending) await expect(p).rejects.toMatchObject({ code: 'not_a_link' })
    expect(calls).toEqual([])
  },
)

test('an older hand-picked slug with a hyphen still reaches the server', async () => {
  const calls: Call[] = []
  await mk(200, {}, calls).hostView('sunny-bbq', { session: SESSION })
  expect(calls[0].url).toBe(`${BASE}/api/app/v1/parties/sunny-bbq/host`)
})

// "Have we got enough?": each op's path and the exact string body the server's
// strict key list accepts (src/app/api/app/v1/parties/[slug]/host/items/**).
test.each([
  ['items/qty', { item_id: 'i1', qty_needed: '24', per_guests: 'none' }],
  ['items/qty', { item_id: 'i1', qty_needed: '24', per_guests: '2' }],
  ['items/enough', {}],
  ['items/keep', { item_ids: 'i1,i2' }],
  ['items/food', { need: 'vegetarian' }],
  ['items', { name: 'Burgers', qty_needed: '10', per_guests: '2' }],
] as const)('hostOp %s posts %j', async (path, body) => {
  const calls: Call[] = []
  await mk(200, { ok: true }, calls).hostOp(SLUG, path, { ...body }, { hostToken: HOST_TOKEN })
  expect(calls[0].url).toBe(`${BASE}/api/app/v1/parties/${SLUG}/host/${path}`)
  expect(calls[0].init.method).toBe('POST')
  expect(JSON.parse(String(calls[0].init.body))).toEqual(body)
})
