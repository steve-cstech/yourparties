import { TEMPLATE_ORDER, TEMPLATE_LABELS, seedItemsFor } from '../../src/lib/templates'
import { ITEM_ICON_KEYS, guessItemIcon } from '../../src/lib/item-icons'
import { UPLOAD_MAX_BYTES, IMAGE_MAX_EDGE } from '../../src/lib/limits'
import { omegaFor, project, rubberband } from '../../src/lib/motion'
import { emptyQueue, startRemoval } from '../../src/lib/undo-queue'
import { DIETARY_KEYS, parseDietaryField } from '../../src/lib/dietary'
import { suggestedQty } from '../../src/lib/enough'
import { DATE_TBD, itsOnMessage, votesLabel, whenOrTbd } from '../../src/lib/date-vote-text'

test('the shared web modules load at runtime in the app', () => {
  expect(TEMPLATE_ORDER[0]).toBe('bbq')
  expect(TEMPLATE_LABELS.custom).toBe('Custom (start empty)')
  expect(seedItemsFor('custom')).toEqual([])
  expect(ITEM_ICON_KEYS).toHaveLength(13)
  expect(guessItemIcon('Burgers')).toBe('burger')
  expect(UPLOAD_MAX_BYTES).toBe(4 * 1024 * 1024)
  expect(IMAGE_MAX_EDGE).toBe(2400)
  expect(omegaFor(1)).toBeCloseTo(2 * Math.PI)
  expect(project(0)).toBe(0)
  expect(rubberband(0, 100)).toBe(0)
  expect(startRemoval(emptyQueue<string>(), 'x').queue.current?.state).toBe('pending')
  expect(DIETARY_KEYS.length).toBeGreaterThan(0)
  expect(parseDietaryField('none')).toEqual([])
  expect(suggestedQty(10, 24)).toBe(3)
  expect(DATE_TBD).toBe('Date to be decided')
  expect(whenOrTbd(null, true)).toBe(DATE_TBD)
  expect(votesLabel(2)).toBe('2 votes')
  expect(itsOnMessage({ title: 'BBQ', whenLabel: 'Sat 8 Aug, 6pm', url: 'u' })).toBe('It’s on! BBQ is on Sat 8 Aug, 6pm. Reply here: u')
})
