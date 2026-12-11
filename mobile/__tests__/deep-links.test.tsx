import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'

jest.mock('expo-secure-store', () => require('../test-utils/memory-secure-store').memorySecureStore())
const params: { slug?: string; token?: string } = {}
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), dismissTo: jest.fn() },
  useLocalSearchParams: () => params,
}))

type Call = { url: string; init: RequestInit }
const mockCalls: Call[] = []
let mockStatus = 200
let mockBody: unknown = {}
jest.mock('../src/api', () => {
  const actual = jest.requireActual('../src/api')
  const fake = (async (url: RequestInfo | URL, init?: RequestInit) => {
    mockCalls.push({ url: String(url), init: init ?? {} })
    return new Response(JSON.stringify(mockBody), { status: mockStatus })
  }) as typeof fetch
  return { ...actual, api: actual.createApi('https://example.test', fake) }
})

import * as SecureStore from 'expo-secure-store'
import { router } from 'expo-router'
import Created from '../app/created/[token]'
import HostLink from '../app/p/[slug]/host/[token]'
import HostLinkPreview from '../app/p/[slug]/host/[token]/preview'
import { saveHostLink } from '../src/secure'

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
const replace = router.replace as jest.Mock
const dismissTo = router.dismissTo as jest.Mock
const TOKEN = 'a'.repeat(43)

beforeEach(() => {
  jest.clearAllMocks()
  store.clear()
  mockCalls.length = 0
  mockStatus = 200
  mockBody = {}
  delete params.slug
  delete params.token
})

test('a host link is checked with the server, saved and the dashboard opened', async () => {
  params.slug = 'abcdefghij'
  params.token = TOKEN
  mockBody = { slug: 'abcdefghij', title: 'Party' }
  await render(<HostLink />)
  await waitFor(() => expect(replace).toHaveBeenCalledWith({ pathname: '/party/[slug]', params: { slug: 'abcdefghij' } }))
  expect(mockCalls[0].url).toMatch(/\/parties\/by-link$/)
  expect(mockCalls[0].init.headers).toMatchObject({ 'x-host-token': TOKEN })
  expect(store.get('yp.host.abcdefghij')).toBe(TOKEN)
})

test('a host link the server refuses keeps the stored link and says Not a party link', async () => {
  const GOOD = 'g'.repeat(43)
  await saveHostLink({ slug: 'abcdefghij', hostToken: GOOD })
  params.slug = 'abcdefghij'
  params.token = TOKEN
  mockStatus = 403
  mockBody = { error: 'forbidden', message: 'nope' }
  await render(<HostLink />)
  expect(await screen.findByText('Not a party link')).toBeTruthy()
  expect(store.get('yp.host.abcdefghij')).toBe(GOOD)
  expect(replace).not.toHaveBeenCalled()
})

test('a host link whose token opens a different party saves nothing', async () => {
  params.slug = 'abcdefghij'
  params.token = TOKEN
  mockBody = { slug: 'kkkkkkkkkk', title: 'Other' }
  await render(<HostLink />)
  expect(await screen.findByText('Not a party link')).toBeTruthy()
  expect(store.size).toBe(0)
  expect(replace).not.toHaveBeenCalled()
})

test('a created link resolves the slug by the token and opens the share screen', async () => {
  params.token = TOKEN
  mockBody = { slug: 'abcdefghij', title: 'Party' }
  await render(<Created />)
  await waitFor(() =>
    expect(replace).toHaveBeenCalledWith({ pathname: '/party/[slug]/created', params: { slug: 'abcdefghij' } }),
  )
  expect(mockCalls[0].init.headers).toMatchObject({ 'x-host-token': TOKEN })
  expect(store.get('yp.host.abcdefghij')).toBe(TOKEN)
})

test('a seeded slug like sunny-bbq shows Not a party link and saves nothing', async () => {
  params.slug = 'sunny-bbq'
  params.token = TOKEN
  await render(<HostLink />)
  expect(await screen.findByText('Not a party link')).toBeTruthy()
  expect(store.size).toBe(0)
  fireEvent.press(screen.getByRole('button'))
  expect(dismissTo).toHaveBeenCalledWith('/')
})

test('an invalid token shows the error and saves nothing', async () => {
  params.slug = 'abcdefghij'
  params.token = 'short'
  await render(<HostLink />)
  expect(await screen.findByText('Not a party link')).toBeTruthy()
  expect(store.size).toBe(0)
  expect(replace).not.toHaveBeenCalled()
})

test('a created link the server refuses says it expired and saves nothing', async () => {
  params.token = TOKEN
  mockStatus = 403
  mockBody = { error: 'unknown_link', message: 'nope' }
  await render(<Created />)
  expect(await screen.findByText("That link has expired or isn't a host link")).toBeTruthy()
  expect(store.size).toBe(0)
})

test('a created link whose returned slug is not a valid slug shows Not a party link', async () => {
  params.token = TOKEN
  mockBody = { slug: 'sunny-bbq', title: 'x' }
  await render(<Created />)
  expect(await screen.findByText('Not a party link')).toBeTruthy()
  expect(store.size).toBe(0)
})

// The web's preview address (/p/<slug>/host/<token>/preview) matches the phones'
// host-link patterns too. Should it ever open the app, it is handled as the host link
// it carries, never "We don't recognise that link".
test('the guest-page preview address is handled as the host link it carries', () => {
  expect(HostLinkPreview).toBe(HostLink)
})
