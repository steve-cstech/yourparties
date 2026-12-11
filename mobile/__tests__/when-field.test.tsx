import { fireEvent, render, screen } from '@testing-library/react-native'
import { Platform, StyleSheet } from 'react-native'
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { fitToWidth, WhenField } from '../src/WhenField'

jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = require('react-native')
  return {
    __esModule: true,
    default: (props: object) => <View testID="native-picker" {...props} />,
    DateTimePickerAndroid: { open: jest.fn() },
  }
})

const layout = (width: number, height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width, height } } })

describe('fitToWidth', () => {
  it('leaves a picker that fits alone', () => {
    expect(fitToWidth(343, { width: 330, height: 420 })).toBeUndefined()
    expect(fitToWidth(null, { width: 330, height: 420 })).toBeUndefined()
    expect(fitToWidth(343, null)).toBeUndefined()
  })

  it('scales a wider picker down from its top and gives back the height it no longer uses', () => {
    const style = fitToWidth(300, { width: 400, height: 400 })
    expect(style).toEqual({ transform: [{ scale: 0.75 }], transformOrigin: 'top', marginBottom: -100 })
  })
})

describe('WhenField on iOS (inline picker)', () => {
  it('lets the picker use the card padding it sits in (iPhone SE: the card is narrower than the picker)', async () => {
    await render(<WhenField label="When" value={new Date(2026, 11, 20, 19, 0)} onChange={() => {}} bleed={16} />)
    await fireEvent.press(screen.getByRole('button', { name: 'When' }))
    const box = screen.getByTestId('when-picker')
    expect(StyleSheet.flatten(box.props.style)).toMatchObject({ marginHorizontal: -16, alignItems: 'center' })
  })

  it('shrinks the picker to fit when even the bled width is too narrow', async () => {
    await render(<WhenField label="When" value={new Date(2026, 11, 20, 19, 0)} onChange={() => {}} />)
    await fireEvent.press(screen.getByRole('button', { name: 'When' }))
    await fireEvent(screen.getByTestId('when-picker'), 'layout', layout(310, 0))
    await fireEvent(screen.getByTestId('native-picker'), 'layout', layout(331, 400))
    const style = StyleSheet.flatten(screen.getByTestId('native-picker').props.style)
    expect(style.transform).toEqual([{ scale: 310 / 331 }])
  })

  it('leaves the picker at its own size where it fits (create screen)', async () => {
    await render(<WhenField label="When" value={new Date(2026, 11, 20, 19, 0)} onChange={() => {}} />)
    await fireEvent.press(screen.getByRole('button', { name: 'When' }))
    await fireEvent(screen.getByTestId('when-picker'), 'layout', layout(343, 0))
    await fireEvent(screen.getByTestId('native-picker'), 'layout', layout(331, 400))
    expect(StyleSheet.flatten(screen.getByTestId('native-picker').props.style) ?? {}).not.toHaveProperty('transform')
  })
})

describe('WhenField shows UK dates', () => {
  it('shows the picked date day first with a 24-hour time', async () => {
    await render(<WhenField label="When" value={new Date(2026, 10, 27, 19, 0)} onChange={() => {}} />)
    expect(screen.getByDisplayValue('Fri 27 Nov 2026, 19:00')).toBeTruthy()
  })

  it('pins the iOS picker to UK English', async () => {
    await render(<WhenField label="When" value={new Date(2026, 10, 27, 19, 0)} onChange={() => {}} />)
    await fireEvent.press(screen.getByRole('button', { name: 'When' }))
    expect(screen.getByTestId('native-picker').props.locale).toBe('en-GB')
  })
})

describe('WhenField on Android (native dialogs)', () => {
  it("opens the date dialog, then a time dialog that follows the phone's own 12/24-hour setting", async () => {
    jest.replaceProperty(Platform, 'OS', 'android')
    const open = jest.mocked(DateTimePickerAndroid.open)
    open.mockClear()
    const onChange = jest.fn()
    await render(<WhenField label="When" value={null} onChange={onChange} />)
    await fireEvent.press(screen.getByRole('button', { name: 'When' }))
    expect(open).toHaveBeenCalledTimes(1)
    expect(open.mock.calls[0][0].mode).toBe('date')
    open.mock.calls[0][0].onChange!({ type: 'set', nativeEvent: { timestamp: 0, utcOffset: 0 } }, new Date(2026, 11, 16))
    expect(open).toHaveBeenCalledTimes(2)
    const time = open.mock.calls[1][0]
    expect(time.mode).toBe('time')
    // Unset, Android uses the phone's setting: a forced 24-hour clock made 5pm easy to pick as 05:00.
    expect(time).not.toHaveProperty('is24Hour')
    time.onChange!({ type: 'set', nativeEvent: { timestamp: 0, utcOffset: 0 } }, new Date(2000, 0, 1, 17, 30))
    expect(onChange).toHaveBeenCalledWith(new Date(2026, 11, 16, 17, 30))
  })
})
