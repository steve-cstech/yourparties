// Give UPCOMING parties' legacy covers (uploaded before the `.r1` variant set) the
// full set of smaller copies, so their guest pages and link previews get them.
// Dry run unless --apply. Re-runnable: covers already marked are skipped.
//
//   node --env-file=.env.local scripts/backfill-image-variants.mjs            # dry run
//   node --env-file=.env.local scripts/backfill-image-variants.mjs --apply
//   ... [--limit N] [--slug <slug>] [--remote]
//
// --apply refuses a SUPABASE_URL that isn't this machine unless --remote is passed
// too: running it against production is a deliberate, separate decision.
//
// The work is src/lib/cover-backfill.ts (integration-tested), run here straight from
// TypeScript: Node 24 strips the types itself, and the small resolve hook below does
// the two things the bundler normally does for src/lib — extensionless relative
// imports (and `@/`) find their `.ts` file, and `server-only` (which throws outside
// React's server build) loads as an empty module. No extra dependency.
import { registerHooks } from 'node:module'

const SRC = new URL('../src/', import.meta.url)
const HAS_EXT = /\.[cm]?[jt]sx?$|\.json$/
// src/ is ES modules (the package has no "type"), so say so up front rather than
// have Node try CommonJS first and warn.
const asModule = (r) => (r.url.startsWith(SRC.href) && r.url.endsWith('.ts') ? { ...r, format: 'module-typescript' } : r)
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true }
    if (specifier.startsWith('@/')) specifier = new URL(specifier.slice(2), SRC).href
    const relative = specifier.startsWith('.') || specifier.startsWith('file:')
    if (relative && context.parentURL?.endsWith('.ts') && !HAS_EXT.test(specifier)) {
      try {
        return asModule(nextResolve(`${specifier}.ts`, context))
      } catch {
        /* not a .ts file: resolve as written */
      }
    }
    return asModule(nextResolve(specifier, context))
  },
})

function usage(msg) {
  if (msg) console.error(msg)
  console.error('usage: node --env-file=.env.local scripts/backfill-image-variants.mjs [--apply] [--limit N] [--slug <slug>] [--remote]')
  process.exit(2)
}

const args = process.argv.slice(2)
let apply = false
let limit
let slug
let remote = false
for (let i = 0; i < args.length; i++) {
  const a = args[i]
  if (a === '--apply') apply = true
  else if (a === '--remote') remote = true
  else if (a === '--limit') {
    limit = Number(args[++i])
    if (!Number.isInteger(limit) || limit < 1) usage('--limit needs a whole number of 1 or more')
  } else if (a === '--slug') {
    slug = args[++i]
    if (!slug || slug.startsWith('--')) usage('--slug needs a slug')
  } else usage(`unknown argument: ${a}`)
}

const URL_ = process.env.SUPABASE_URL
if (!URL_ || !process.env.SUPABASE_SECRET_KEY) {
  usage('Set SUPABASE_URL and SUPABASE_SECRET_KEY, e.g. with --env-file=.env.local')
}

const HOST = new URL(URL_).host
const LOCAL = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(URL_).hostname)
if (apply && !LOCAL && !remote) {
  console.error(`refusing --apply against ${HOST}: that is not this machine. Add --remote if you mean it.`)
  process.exit(2)
}

const { createClient } = await import('@supabase/supabase-js')
const { runCoverBackfill } = await import('../src/lib/cover-backfill.ts')

const sb = createClient(URL_, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } })

console.log(`${apply ? 'APPLY' : 'DRY RUN (pass --apply to make changes)'} against ${HOST}`)
if (slug) console.log(`only party ${slug}`)
if (limit) console.log(`at most ${limit} part${limit === 1 ? 'y' : 'ies'}`)

const line = (r) => {
  switch (r.status) {
    case 'planned':
      return `would move  ${r.slug}: ${r.oldPath} -> ${r.newPath} (+4 variants; new name chosen at apply)`
    case 'done':
      return r.oldRemoved
        ? `done        ${r.slug}: ${r.oldPath} -> ${r.newPath}`
        : `done        ${r.slug}: ${r.oldPath} -> ${r.newPath}, BUT removing the old file failed (${r.error}); ${r.oldPath} stays public until it is removed by hand or the party is deleted`
    case 'skipped':
      return `skipped     ${r.slug}: ${r.reason === 'changed' ? 'changed (the host replaced or removed the cover meanwhile; new set taken back)' : r.reason}${r.leftover ? ` — ${r.leftover}` : ''}`
    case 'failed':
      return `FAILED      ${r.slug}: ${r.stage}: ${r.error}${r.leftover ? ` — ${r.leftover}` : ''}${r.stage === 'row' && r.leftover?.includes('kept') ? '' : ' (row and old file untouched)'}`
  }
}

let results
try {
  results = await runCoverBackfill(sb, { apply, limit, slug, onResult: (r) => console.log(line(r)) })
} catch (err) {
  console.error(`backfill stopped: ${err instanceof Error ? err.message : err}`)
  results = null
}

if (results === null) {
  process.exitCode = 1
} else {
  const count = (f) => results.filter(f).length
  const summary = {
    candidates: results.length,
    planned: count((r) => r.status === 'planned'),
    done: count((r) => r.status === 'done'),
    oldFileLeft: count((r) => r.status === 'done' && !r.oldRemoved),
    skipped: count((r) => r.status === 'skipped'),
    failed: count((r) => r.status === 'failed'),
    leftover: count((r) => Boolean(r.leftover)),
  }
  console.log(
    `summary: ${summary.candidates} candidate(s); ` +
      (apply ? `${summary.done} done (${summary.oldFileLeft} old file(s) left), ` : `${summary.planned} would move, `) +
      `${summary.skipped} skipped, ${summary.failed} failed` +
      (summary.leftover ? `, ${summary.leftover} with files left behind (see above)` : ''),
  )
  if (results.length === 0) console.log(slug ? `no party with slug ${slug} has a cover` : 'nothing to do: no upcoming party has a legacy cover')
  // exitCode, not exit(): a piped log (| tee) keeps its last lines.
  process.exitCode = summary.failed || summary.oldFileLeft || summary.leftover ? 1 : 0
}
