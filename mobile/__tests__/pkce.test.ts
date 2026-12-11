import { randomBytes, sha256 } from '../test-utils/node-crypto'

// expo-crypto's native side isn't there under jest; stand in with Node's, which is
// also what the server uses (challengeFor in src/lib/host-auth.ts).
jest.mock('expo-crypto', () => require('../test-utils/node-crypto').expoCryptoMock())

import { challengeFor, newVerifier } from '../src/pkce'

const SECRET_RE = /^[A-Za-z0-9_-]{43}$/

test('a verifier is 43 base64url characters, like every secret the server accepts', () => {
  for (let i = 0; i < 50; i++) expect(newVerifier()).toMatch(SECRET_RE)
  expect(newVerifier()).not.toBe(newVerifier())
})

test("the challenge is the server's base64url(sha256(verifier)), unpadded", async () => {
  for (let i = 0; i < 20; i++) {
    const verifier = randomBytes(32).toString('base64url')
    const challenge = await challengeFor(verifier)
    expect(challenge).toBe(sha256(verifier, 'base64url'))
    expect(challenge).toMatch(SECRET_RE)
  }
})
