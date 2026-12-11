import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Test utility: a flat list of the style rules in a stylesheet, each with its
// selector list, declaration body, source position and enclosing at-rule
// preludes. Just enough CSS parsing for the tests that pin globals.css rules.
export interface CssRule {
  selectors: string[]
  body: string
  index: number
  ancestors: string[]
}

export function parseRules(source: string): CssRule[] {
  const css = source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length))
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, (m) => '"' + ' '.repeat(m.length - 2) + '"')
  const rules: CssRule[] = []
  const stack: { prelude: string; at: number; bodyStart: number }[] = []
  let preludeStart = 0
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '{') {
      stack.push({ prelude: css.slice(preludeStart, i).trim(), at: preludeStart, bodyStart: i + 1 })
      preludeStart = i + 1
    } else if (ch === '}') {
      const open = stack.pop()
      if (open && !open.prelude.startsWith('@')) {
        rules.push({
          selectors: open.prelude.split(',').map((s) => s.trim()),
          body: css.slice(open.bodyStart, i),
          index: open.at,
          ancestors: stack.map((s) => s.prelude),
        })
      }
      preludeStart = i + 1
    } else if (ch === ';' && stack.length > 0 && !stack[stack.length - 1].prelude.startsWith('@')) {
      // A declaration inside a style rule ends here; the next prelude can't start before it.
      preludeStart = i + 1
    }
  }
  return rules
}

export function readGlobalsCss(): string {
  return readFileSync(fileURLToPath(new URL('../src/app/globals.css', import.meta.url)), 'utf8')
}

// True when `selector` names `className` as a whole class token (".btn" is not ".btn-primary").
export function hasClass(selector: string, className: string): boolean {
  const escaped = className.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`${escaped}(?![\\w-])`).test(selector)
}
