import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Vercel leaves mobile/ out of its build (.vercelignore), and `next build` type-checks
// every .ts file the root tsconfig includes, tests among them. A root file that IMPORTS
// from mobile/ therefore passes CI (where mobile/ exists) and fails the web deploy with
// "Cannot find module" (seen on a preview, 2026-11-26). Reading a mobile/ file as text
// with readFileSync is fine: that only runs where the tests run.
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/
function files(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((f) => {
    const p = `${dir}/${f}`
    if (f === 'node_modules') return []
    return statSync(join(ROOT, p)).isDirectory() ? files(p) : CODE.test(p) ? [p] : []
  })
}
// The files at the top of the repo too (next.config.mjs, vitest.config.ts, …).
const rootFiles = readdirSync(ROOT).filter((f) => CODE.test(f) && statSync(join(ROOT, f)).isFile())

/** Relative import/require specifiers in `src` that resolve into the repo's top-level mobile/. */
function mobileImports(file: string, src: string): string[] {
  const specifiers = [...src.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1])
  return specifiers.filter((s) => {
    if (!s.startsWith('.')) return false
    const target = relative(ROOT, resolve(ROOT, dirname(file), s))
    return target === 'mobile' || target.startsWith('mobile/')
  })
}

describe('nothing the web build type-checks imports from mobile/', () => {
  it('Vercel still leaves mobile/ out, which is why this matters', () => {
    expect(readFileSync(join(ROOT, '.vercelignore'), 'utf8')).toMatch(/^mobile\/$/m)
  })

  it('holds for src, test, scripts and the files at the top of the repo', () => {
    // This file is left out: the examples below are written as imports on purpose.
    const offenders = [...['src', 'test', 'scripts'].flatMap(files), ...rootFiles]
      .filter((file) => file !== 'test/unit/no-mobile-imports.test.ts')
      .filter((file) => mobileImports(file, readFileSync(join(ROOT, file), 'utf8')).length > 0)
    expect(offenders).toEqual([])
  })

  it('the check sees every way of importing, and only the real mobile/ folder', () => {
    const at = 'test/unit/x.test.ts'
    expect(mobileImports(at, "import { a } from '../../mobile/scripts/a.mjs'")).toHaveLength(1)
    expect(mobileImports(at, "const a = await import('../../mobile/src/config')")).toHaveLength(1)
    expect(mobileImports(at, "const j = require('../../mobile/app.json')")).toHaveLength(1)
    expect(mobileImports('vitest.config.ts', "import x from './mobile/x'")).toHaveLength(1)
    // A folder that merely shares the name, an alias, a package, or text that isn't an import.
    expect(mobileImports('src/app/page.tsx', "import Nav from '../components/mobile/Nav'")).toEqual([])
    expect(mobileImports(at, "import Nav from '@/components/mobile/Nav'")).toEqual([])
    expect(mobileImports(at, "readFileSync('mobile/package.json')")).toEqual([])
  })
})
