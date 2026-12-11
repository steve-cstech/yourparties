import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// A touch screen has no hover, but mobile browsers still apply :hover on tap and
// leave it stuck until the next tap elsewhere (a lifted, brightened button that
// was released long ago). So every :hover rule lives inside @media (hover: hover).
const HOVER_MEDIA = /@media[^{]*\(\s*hover\s*:\s*hover\s*\)/

// Selectors containing :hover that are not nested in a hover-capable media query.
function unguardedHoverSelectors(source: string): string[] {
  const css = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""')
  const stack: string[] = []
  const bad: string[] = []
  let prelude = ''
  for (const ch of css) {
    if (ch === '{') {
      const p = prelude.trim()
      if (!p.startsWith('@') && /:hover\b/.test(p) && !stack.some((s) => HOVER_MEDIA.test(s))) {
        bad.push(...p.split(',').map((s) => s.trim()).filter((s) => /:hover\b/.test(s)))
      }
      stack.push(p)
      prelude = ''
    } else if (ch === '}') {
      stack.pop()
      prelude = ''
    } else if (ch === ';') {
      prelude = ''
    } else {
      prelude += ch
    }
  }
  return bad
}

describe('the hover-guard scanner', () => {
  it('flags a bare :hover rule', () => {
    expect(unguardedHoverSelectors('.a:hover { color: red; }')).toEqual(['.a:hover'])
  })
  it('flags only the hover half of a selector list', () => {
    expect(unguardedHoverSelectors('.a--on, .a--on:hover { color: red; }')).toEqual(['.a--on:hover'])
  })
  it('accepts :hover inside @media (hover: hover), also when combined with another query', () => {
    expect(
      unguardedHoverSelectors(
        '@media (hover: hover) { .a:hover { color: red; } }\n' +
          '@media (hover: hover) and (prefers-reduced-motion: no-preference) { .b:hover { x: y; } }',
      ),
    ).toEqual([])
  })
  it('does not accept a different media query', () => {
    expect(unguardedHoverSelectors('@media (min-width: 900px) { .a:hover { x: y; } }')).toEqual(['.a:hover'])
  })
  it('ignores comments and strings that mention :hover', () => {
    expect(unguardedHoverSelectors('/* .a:hover { } */ .b { content: ":hover {"; }')).toEqual([])
  })
})

describe('globals.css', () => {
  const css = readFileSync(fileURLToPath(new URL('../../src/app/globals.css', import.meta.url)), 'utf8')
  it('puts every :hover rule inside @media (hover: hover)', () => {
    expect(unguardedHoverSelectors(css)).toEqual([])
  })
})
