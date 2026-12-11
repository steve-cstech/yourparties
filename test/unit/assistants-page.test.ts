import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// /assistants is the people-facing page for the assistant channel. Its numbers and links
// are copied by hand from code that moves on its own, so this reads the sources and fails
// when they drift apart. It reads files rather than importing: agent-api.ts is
// server-only and pulls in Supabase.
const root = join(__dirname, '../..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')

const page = read('src/app/assistants/page.tsx')
const agentApi = read('src/lib/agent-api.ts')

describe('the /assistants page', () => {
  it('states the hourly cap the assistant channel enforces', () => {
    const enforced = /export const AGENT_CREATE_PER_IP_HOUR = (\d+)/.exec(agentApi)?.[1]
    const stated = /(\d+) an hour/.exec(page)?.[1]
    expect(enforced).toBeTruthy()
    expect(stated).toBe(enforced)
  })

  it('links the server, the guide for assistants and the by-hand route', () => {
    expect(page).toContain('/api/mcp')
    expect(page).toContain('href="/llms.txt"')
    expect(page).toContain('href="/create"')
  })

  it('is linked from the footer and listed in llms.txt', () => {
    expect(read('src/components/SiteFooter.tsx')).toContain('href="/assistants"')
    expect(read('public/llms.txt')).toContain('https://www.yourparties.com/assistants')
  })

  it('is linked from the landing page', () => {
    expect(read('src/app/page.tsx')).toContain('href="/assistants"')
  })

  it('stays off the analytics SDKs the landing page alone may load', () => {
    expect(page).not.toMatch(/@vercel\/analytics|PageSpeed/)
  })
})
