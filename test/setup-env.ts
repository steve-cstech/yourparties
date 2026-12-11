import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Load .env.local into process.env so integration tests can reach local Supabase.
// If it's absent (e.g. CI with no DB), the integration suites self-skip.
try {
  const path = fileURLToPath(new URL('../.env.local', import.meta.url))
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2]
  }
} catch {
  /* no .env.local — integration tests will skip */
}

// Tests must never reach Resend, whatever .env.local holds: integration tests run
// real code paths that send (e.g. an RSVP with an address emails a confirmation),
// and with no key sendEmail prints to the log and reports success instead.
delete process.env.RESEND_API_KEY
