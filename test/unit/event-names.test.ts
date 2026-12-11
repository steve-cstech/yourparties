import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The event names live in two places: the EventName union in src/lib/events.ts and
// the events_name_check CHECK, which each migration that adds a name drops and
// re-lists in full. A name in the union but not the CHECK is a silent loss (logEvent
// swallows the failed insert), so read the latest re-listing back and compare. The
// latest one is found by number, so a new migration is picked up without editing
// this test.
const migrationsDir = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url))

function latestEventsCheck(): { file: string; sql: string } {
  const files = readdirSync(migrationsDir)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort()
  const withCheck = files.filter((f) =>
    /add constraint events_name_check/.test(readFileSync(migrationsDir + f, 'utf8')),
  )
  const file = withCheck.at(-1)
  if (!file) throw new Error('no migration adds events_name_check')
  return { file, sql: readFileSync(migrationsDir + file, 'utf8') }
}

function checkNames(sql: string): string[] {
  const all = [...sql.matchAll(/add constraint events_name_check\s+check\s*\(\s*name in \(([^)]*)\)/g)]
  const last = all.at(-1)
  if (!last) throw new Error('could not read the events_name_check list')
  return (last[1].match(/'[a-z_]+'/g) ?? []).map((s) => s.replace(/'/g, ''))
}

function unionNames(): string[] {
  const src = readFileSync(
    fileURLToPath(new URL('../../src/lib/events.ts', import.meta.url)),
    'utf8',
  )
  const m = src.match(/export type EventName =([\s\S]*?)\n\n/)
  if (!m) throw new Error('could not find the EventName union in events.ts')
  const body = m[1]
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
  return (body.match(/'[a-z_]+'/g) ?? []).map((s) => s.replace(/'/g, ''))
}

describe('events_name_check sync (latest migration ↔ EventName)', () => {
  const { file, sql } = latestEventsCheck()

  it('reads the latest migration that re-lists the names', () => {
    // Guards the finder itself: 0041 is the newest at the time of writing.
    expect(file >= '0041_date_vote.sql').toBe(true)
  })

  it('allows exactly the EventName union', () => {
    const fromSql = checkNames(sql)
    const fromTs = unionNames()
    expect(new Set(fromSql).size, `duplicate name in ${file}`).toBe(fromSql.length)
    expect(new Set(fromTs).size, 'duplicate name in EventName').toBe(fromTs.length)
    expect([...fromSql].sort(), `${file} vs src/lib/events.ts`).toEqual([...fromTs].sort())
  })
})
