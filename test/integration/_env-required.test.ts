import { describe, it, expect } from 'vitest'

// Every integration suite self-skips without SUPABASE_SECRET_KEY, which is right on
// a laptop with no database and dangerous in CI: if the workflow's env export ever
// broke, the whole integration layer would "pass" by skipping. In CI this fails
// instead. Locally (no CI variable) it passes trivially.
describe('integration environment', () => {
  it('has the local Supabase keys in CI', () => {
    if (!process.env.CI) return
    expect(process.env.SUPABASE_SECRET_KEY, 'SUPABASE_SECRET_KEY').toBeTruthy()
    expect(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY').toBeTruthy()
  })
})
