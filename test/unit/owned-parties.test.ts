import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { OWNED_PARTY_COLUMNS } from '@/lib/host-auth'

// The My parties list is one RPC (0021). Its `returns table (...)` column list is
// the contract the OwnedParty view model relies on — keep the two in step.
describe('owned_parties_summary RPC', () => {
  it('returns exactly the OwnedParty columns, in order, and never host_token', () => {
    const sql = readFileSync(
      fileURLToPath(new URL('../../supabase/migrations/0021_owned_parties_summary.sql', import.meta.url)),
      'utf8',
    )
    const block = sql.match(/returns table \(([\s\S]*?)\)\s*language/)?.[1]
    expect(block).toBeTruthy()
    const cols = block!
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => l.split(/\s+/)[0].replace(/,$/, ''))
    expect(cols).toEqual([...OWNED_PARTY_COLUMNS])
    expect(cols).not.toContain('host_token')
    // The SQL body (not the header comment, which explains the rule) never touches it.
    expect(sql.slice(sql.indexOf('as $$'))).not.toMatch(/host_token/)
  })
})
