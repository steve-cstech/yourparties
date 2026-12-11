// Node's crypto, for tests to check the app's PKCE maths against what the server
// runs (challengeFor in src/lib/host-auth.ts). Typed here so the app's tsconfig
// needn't take in Node's types.
interface NodeCrypto {
  createHash(alg: 'sha256'): { update(data: string): { digest(encoding: 'base64' | 'base64url'): string } }
  randomBytes(n: number): Uint8Array & { toString(encoding: 'base64url'): string }
}

const nodeCrypto = require('node:crypto') as NodeCrypto

export const sha256 = (data: string, encoding: 'base64' | 'base64url') =>
  nodeCrypto.createHash('sha256').update(data).digest(encoding)

export const randomBytes = (n: number) => nodeCrypto.randomBytes(n)

// The jest.mock('expo-crypto') factory both PKCE tests use.
export const expoCryptoMock = () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { BASE64: 'base64' },
  getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)),
  digestStringAsync: async (_alg: string, data: string) => sha256(data, 'base64'),
})
