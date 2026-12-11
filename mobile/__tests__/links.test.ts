import { captureHostLink } from '../src/links'

const TOKEN = 'a'.repeat(43)

test('captureHostLink accepts a base32 slug and a 43-char token', () => {
  expect(captureHostLink({ slug: 'abcdefghij', token: TOKEN })).toEqual({ slug: 'abcdefghij', hostToken: TOKEN })
})

test('captureHostLink refuses a slug with a slash, a hyphenated slug, or a short token', () => {
  expect(captureHostLink({ slug: '../x', token: TOKEN })).toBeNull()
  expect(captureHostLink({ slug: 'sunny-bbq', token: TOKEN })).toBeNull()
  expect(captureHostLink({ slug: 'abcdefghij', token: 'a'.repeat(42) })).toBeNull()
  expect(captureHostLink({ slug: 'abcdefghij' })).toBeNull()
  expect(captureHostLink({ token: TOKEN })).toBeNull()
})
