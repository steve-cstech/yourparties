import '@testing-library/react-native/matchers'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { ITEM_ICON_KEYS } from '../../src/lib/item-icons'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { IconPickerSheet, ITEM_ICONS, ItemIcon } from '../src/icons'

const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }

test('every icon key has a native icon', () => {
  for (const k of ITEM_ICON_KEYS) expect(ITEM_ICONS[k]).toBeDefined()
})

test('ItemIcon guesses from the name when no icon is set', async () => {
  await render(<ItemIcon name="Charcoal" icon={null} />)
  expect(screen.getByLabelText('Charcoal & gas')).toBeTruthy()
})

test('ItemIcon prefers the chosen icon over the guess', async () => {
  await render(<ItemIcon name="Charcoal" icon="gift" />)
  expect(screen.getByLabelText('Gifts')).toBeTruthy()
})

test('the picker shows 13 options, marks the current one and reports a pick', async () => {
  const onPick = jest.fn()
  const onClose = jest.fn()
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <IconPickerSheet visible value={null} guess="cake" onPick={onPick} onClose={onClose} />
    </SafeAreaProvider>,
  )
  for (const k of ITEM_ICON_KEYS) expect(ITEM_ICONS[k]).toBeDefined()
  expect(screen.getByRole('button', { name: 'Dessert' })).toBeSelected()
  expect(screen.getByRole('button', { name: 'Ice' })).not.toBeSelected()
  // Just the 13 cells: the sheet is accessibility-modal, so the backdrop is out of
  // VoiceOver's reach (its escape gesture closes the sheet instead).
  expect(screen.getAllByRole('button').length).toBe(13)
  fireEvent.press(screen.getByRole('button', { name: 'Ice' }))
  expect(onPick).toHaveBeenCalledWith('ice')
  expect(onClose).toHaveBeenCalled()
})
