import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { useState } from 'react'
import { Platform, View, type LayoutChangeEvent, type ViewStyle } from 'react-native'
import { ukWhen } from './dates'
import { space } from './theme'
import { Tappable } from './tappable'
import { Button, Field } from './ui'

type Size = { width: number; height: number }

// The iOS inline picker sizes itself natively (its compressed fitting size) and
// ignores the width it is given, so in a narrow container (a Card on a 375pt
// iPhone SE) it pokes out on the right. When it is wider than its row, scale it
// down from the top and hand back the height the scaling freed.
export function fitToWidth(available: number | null, picker: Size | null): ViewStyle | undefined {
  if (!available || !picker || picker.width <= available) return undefined
  const scale = available / picker.width
  return { transform: [{ scale }], transformOrigin: 'top', marginBottom: -picker.height * (1 - scale) }
}

// Date + time, as the wall-clock the server reads in the party's zone, shown UK style
// (ukWhen; the iOS picker is pinned to en-GB). Android chains the
// native date and time dialogs; iOS shows one inline picker. `bleed` is the
// horizontal padding of the container the picker may spread into (a Card's), so it
// gets nearly the screen's width before it has to shrink. Android's time dialog
// follows the phone's own 12/24-hour setting (no is24Hour): forced to 24-hour, its
// clock puts 1-12 and 13-24 on two rings, and a tap on "5" meant for 5pm gave 05:00.
export function WhenField({
  label,
  value,
  onChange,
  clearable,
  bleed = 0,
}: {
  label: string
  value: Date | null
  onChange: (d: Date | null) => void
  clearable?: boolean
  bleed?: number
}) {
  const [show, setShow] = useState(false)
  const [available, setAvailable] = useState<number | null>(null)
  const [picker, setPicker] = useState<Size | null>(null)
  const onRow = (e: LayoutChangeEvent) => setAvailable(e.nativeEvent.layout.width)
  const onPicker = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    setPicker((p) => (p && p.width === width && p.height === height ? p : { width, height }))
  }
  function open() {
    const start = value ?? new Date()
    if (Platform.OS !== 'android') return setShow((v) => !v)
    DateTimePickerAndroid.open({
      value: start,
      mode: 'date',
      onChange: (e, date) => {
        if (e.type !== 'set' || !date) return
        DateTimePickerAndroid.open({
          value: date,
          mode: 'time',
          onChange: (e2, time) => {
            if (e2.type !== 'set' || !time) return
            onChange(new Date(date.getFullYear(), date.getMonth(), date.getDate(), time.getHours(), time.getMinutes()))
          },
        })
      },
    })
  }
  return (
    <View style={{ gap: space.xs }}>
      <Tappable accessibilityRole="button" accessibilityLabel={label} onPress={open}>
        <View pointerEvents="none">
          <Field label={label} value={value ? ukWhen(value) : ''} placeholder="Pick a date and time" editable={false} />
        </View>
      </Tappable>
      {show && Platform.OS === 'ios' ? (
        <View testID="when-picker" onLayout={onRow} style={{ marginHorizontal: -bleed, alignItems: 'center' }}>
          <DateTimePicker
            value={value ?? new Date()}
            mode="datetime"
            display="inline"
            locale="en-GB"
            onLayout={onPicker}
            style={fitToWidth(available, picker)}
            onChange={(_, d) => d && onChange(d)}
          />
        </View>
      ) : null}
      {clearable && value ? <Button title={`Clear ${label.toLowerCase()}`} variant="secondary" onPress={() => onChange(null)} /> : null}
    </View>
  )
}
