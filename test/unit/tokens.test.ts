import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { newGuestSlug, newHostToken, newGuestToken } from '@/lib/tokens'

describe('newGuestSlug', () => {
  it('is 10 lowercase base32 chars and matches the validation regex', () => {
    for (let i = 0; i < 50; i++) expect(newGuestSlug()).toMatch(/^[a-z2-7]{10}$/)
  })
  it('is collision-free across many draws', () => {
    const set = new Set(Array.from({ length: 5000 }, () => newGuestSlug()))
    expect(set.size).toBe(5000)
  })
})

describe('newHostToken', () => {
  it('is url-safe base64url with no padding (~43 chars)', () => {
    const t = newHostToken()
    expect(t).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(t.length).toBeGreaterThanOrEqual(42)
  })
  it('is collision-free across many draws', () => {
    const set = new Set(Array.from({ length: 5000 }, () => newHostToken()))
    expect(set.size).toBe(5000)
  })
})

describe('newGuestToken', () => {
  it('is 32 hex chars (128 bits)', () => {
    expect(newGuestToken()).toMatch(/^[0-9a-f]{32}$/)
  })
  it('is collision-free across many draws', () => {
    const set = new Set(Array.from({ length: 5000 }, () => newGuestToken()))
    expect(set.size).toBe(5000)
  })
})

// The seed scripts insert parties straight into the database, so they mint their
// own host link. It must be as strong as newHostToken's: the live example's host
// link comes from scripts/seed-demo.mjs. The scripts use node:crypto directly
// (32 random bytes, base64url: the same shape), so read them back.
describe('seed scripts mint host tokens like newHostToken', () => {
  it.each(['seed-demo.mjs', 'seed-party.mjs'])('%s uses randomBytes(32) as base64url', (file) => {
    const src = readFileSync(fileURLToPath(new URL(`../../scripts/${file}`, import.meta.url)), 'utf8')
    const line = src.split('\n').find((l) => /host_token:/.test(l))
    expect(line, `no host_token in ${file}`).toBeTruthy()
    expect(line).toMatch(/host_token:\s*randomBytes\(32\)\.toString\('base64url'\)/)
    expect(src).toMatch(/import \{[^}]*\brandomBytes\b[^}]*\} from 'node:crypto'/)
    expect(src).not.toMatch(/Math\.random/)
  })
})
