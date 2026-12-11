import { useMemo, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { TIME_ZONES, zoneCity, zoneGroups } from '../../src/lib/time-zones'
import { haptic } from './haptics'
import { BottomSheet } from './sheet'
import { Tappable } from './tappable'
import { colors, radius, space } from './theme'
import { bodyText, Field, mutedText } from './ui'

// The time-zone choice for a party: a search field over the shared list (about 120
// cities, far too many for an OptionsSheet). Typing narrows by city, region or id.
// `deviceZone` is always offered, even when it isn't on the list.
export function TimeZoneSheet({
  visible,
  value,
  deviceZone,
  onPick,
  onClose,
}: {
  visible: boolean
  value: string
  deviceZone: string | null
  onPick: (zone: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    return zoneGroups(value, deviceZone)
      .map((g) => ({
        region: g.region,
        zones: g.zones.filter(
          (z) =>
            !q ||
            z.city.toLowerCase().includes(q) ||
            z.id.toLowerCase().replace(/_/g, ' ').includes(q) ||
            g.region.toLowerCase().includes(q),
        ),
      }))
      .filter((g) => g.zones.length > 0)
  }, [query, value, deviceZone])
  return (
    <BottomSheet visible={visible} title="Time zone" onClose={onClose} testID="time-zone-sheet">
      <Field
        label="Search"
        value={query}
        onChangeText={setQuery}
        placeholder={`e.g. ${TIME_ZONES[0].city}`}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <ScrollView style={{ maxHeight: 360, flexShrink: 1 }} keyboardShouldPersistTaps="handled">
        {groups.length === 0 ? <Text style={[mutedText, { paddingVertical: space.md }]}>No match.</Text> : null}
        {groups.map((g) => (
          <View key={g.region} style={{ paddingTop: space.sm }}>
            <Text style={mutedText}>{g.region}</Text>
            {g.zones.map((z) => {
              const selected = z.id === value
              return (
                <Tappable
                  key={z.id}
                  feedback="tint"
                  accessibilityRole="button"
                  accessibilityLabel={z.city}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    haptic.selection()
                    onPick(z.id)
                    setQuery('')
                    onClose()
                  }}
                  style={{
                    minHeight: 44,
                    justifyContent: 'center',
                    paddingHorizontal: space.sm,
                    borderRadius: radius.sm,
                    backgroundColor: selected ? colors.accentTint : undefined,
                  }}
                >
                  <Text style={bodyText}>{zoneCity(z.id)}</Text>
                </Tappable>
              )
            })}
          </View>
        ))}
      </ScrollView>
    </BottomSheet>
  )
}
