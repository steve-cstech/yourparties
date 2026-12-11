import { mergeParties } from '../src/parties'

const owned = (slug: string, starts_at: string | null) => ({
  title: slug,
  guest_slug: slug,
  starts_at,
  going_count: 0,
  open_items: 0,
  photo_count: 0,
})

test('mergeParties keeps one row per slug and marks it both', () => {
  const rows = mergeParties([owned('aaa', null)], [{ slug: 'aaa', hostToken: 't' }])
  expect(rows).toEqual([{ slug: 'aaa', title: 'aaa', startsAt: null, source: 'both' }])
})
test('held-only rows come after owned ones with a null title', () => {
  const rows = mergeParties([owned('aaa', null)], [{ slug: 'bbb', hostToken: 't' }, { slug: 'ccc', hostToken: 't' }])
  expect(rows.map((r) => [r.slug, r.title, r.source])).toEqual([
    ['aaa', 'aaa', 'owned'],
    ['bbb', null, 'link'],
    ['ccc', null, 'link'],
  ])
})
test('owned rows are newest first with undated ones last', () => {
  const rows = mergeParties(
    [owned('old', '2026-01-01T10:00:00Z'), owned('none', null), owned('new', '2026-12-01T10:00:00Z')],
    [],
  )
  expect(rows.map((r) => r.slug)).toEqual(['new', 'old', 'none'])
})
