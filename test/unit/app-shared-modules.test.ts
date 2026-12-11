import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// These are the only src/lib modules the Expo app may bundle (through Metro watchFolders),
// so a runtime import here would drag server code, or a module Hermes can't run, into it.
// Type-only imports are erased and stay allowed.
const SHARED = ['limits.ts', 'item-icons.ts', 'templates.ts', 'app-api-types.ts', 'motion.ts', 'undo-queue.ts', 'dietary.ts', 'enough.ts', 'date-vote-text.ts', 'time-zones.ts']

function source(file: string) {
  return readFileSync(fileURLToPath(new URL(`../../src/lib/${file}`, import.meta.url)), 'utf8')
}

function runtimeImports(src: string): string[] {
  const fromClauses = src.match(/\b(?:import|export)\s[^'";]*?\bfrom\s*['"][^'"]+['"]/g) ?? []
  const bare = src.match(/^\s*import\s*['"][^'"]+['"]/gm) ?? []
  const dynamic = src.match(/\b(?:import|require)\s*\([^)]*\)/g) ?? []
  return [...fromClauses.filter((s) => !/^(?:import|export)\s+type\s/.test(s)), ...bare, ...dynamic]
}

describe('modules shared with the app keep no runtime imports', () => {
  for (const file of SHARED) {
    it(file, () => {
      expect(runtimeImports(source(file))).toEqual([])
    })
  }

  it('the check catches each kind of runtime import', () => {
    const src = [
      "import type { T } from './types'",
      "export type { U } from './types'",
      "import { z } from 'zod'",
      "export { a } from './a'",
      "import './side-effect'",
      "const m = require('./m')",
      '',
    ].join('\n')
    expect(runtimeImports(src)).toEqual([
      "import { z } from 'zod'",
      "export { a } from './a'",
      "import './side-effect'",
      "require('./m')",
    ])
  })
})
