import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OFFLINE, orOffline } from '../../src/lib/offline'

// A Server Action call that fails to reach the server (no connection, a dropped
// request) throws in the browser. Unhandled inside a transition, that replaces the
// guest page with "This page couldn't load" and loses whatever the guest typed. So
// every guest component wraps the call in orOffline, which turns the throw into
// the form's ordinary error result. This reads the sources and fails on any call to
// a guest action that isn't wrapped.

const GUEST_ACTION_MODULES = ['claims', 'rsvp', 'songs', 'photos', 'reports', 'date-votes', 'guest-email']
const DIR = join(__dirname, '../../src/components')

function guestActionImports(src: string): string[] {
  const names: string[] = []
  const re = /import\s*\{([^}]*)\}\s*from\s*'@\/actions\/([\w-]+)'/g
  for (const m of src.matchAll(re)) {
    if (!GUEST_ACTION_MODULES.includes(m[2])) continue
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()
      if (name && !name.startsWith('type ')) names.push(name)
    }
  }
  return names
}

describe('guest action calls survive a dropped connection', () => {
  const files = readdirSync(DIR).filter((f) => /\.tsx?$/.test(f))
  const users = files
    .map((f) => ({ f, src: readFileSync(join(DIR, f), 'utf8') }))
    .map(({ f, src }) => ({ f, src, names: guestActionImports(src) }))
    .filter((u) => u.names.length > 0)

  it('finds the guest components that call actions', () => {
    const found = users.map((u) => u.f).sort()
    for (const f of ['BringList.tsx', 'DateVote.tsx', 'Playlist.tsx', 'PhotoWall.tsx', 'ReportForm.tsx', 'RsvpWidget.tsx']) {
      expect(found).toContain(f)
    }
  })

  for (const { f, src, names } of users) {
    it(`${f}: every guest action call goes through orOffline`, () => {
      for (const name of names) {
        const calls = [...src.matchAll(new RegExp(`\\b${name}\\(`, 'g'))]
        expect(calls.length, `${name} is never called in ${f}`).toBeGreaterThan(0)
        const wrapped = [...src.matchAll(new RegExp(`orOffline\\(${name}\\(`, 'g'))]
        expect(wrapped.length, `${f} calls ${name} without orOffline`).toBe(calls.length)
      }
    })
  }
})

// Host and admin components call actions too: a dropped connection there blanks the
// page the same way. Each call below must be wrapped. AdminReports calls its actions
// through `run`, so the wrap is on the one `action(fd)` call inside it.
const OTHER_WRAPPED: { file: string; call: string; why: string }[] = [
  { file: 'SaveToAccount.tsx', call: 'orOffline(saveToMyAccount(', why: 'saveToMyAccount' },
  {
    file: 'AdminReports.tsx',
    call: 'orOffline(action(',
    why: 'resolveReportAction, removeReportedPhoto, takeDownParty (all via run)',
  },
]

describe('host and admin action calls survive a dropped connection', () => {
  for (const { file, call, why } of OTHER_WRAPPED) {
    it(`${file}: ${why} goes through orOffline`, () => {
      const src = readFileSync(join(DIR, file), 'utf8')
      expect(src).toContain(call)
      // No bare call to the same action left beside the wrapped one.
      const bare = call.replace('orOffline(', '')
      const total = [...src.matchAll(new RegExp(bare.replace(/[()]/g, '\\$&'), 'g'))].length
      expect(total, `${file} has a call to ${bare} outside orOffline`).toBe(1)
    })
  }
})

describe('orOffline', () => {
  it('passes a result through', async () => {
    await expect(orOffline(Promise.resolve({ ok: true as const }))).resolves.toEqual({ ok: true })
  })

  it('turns a thrown call into the offline error result', async () => {
    await expect(orOffline(Promise.reject(new TypeError('Failed to fetch')))).resolves.toEqual({
      ok: false,
      error: OFFLINE,
    })
  })
})
