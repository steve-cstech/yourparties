import { Text } from 'react-native'
import { NOT_RECOGNISED } from './api'
import { bodyText, Button, goHome, Screen } from './ui'

// A link the app can't use: no screen matches it (app/+not-found.tsx), or its party
// address isn't one (the dashboard and share screens). It never shows the address:
// a host link's address IS its secret.
export function UnknownLink() {
  return (
    <Screen title={NOT_RECOGNISED}>
      <Text style={bodyText}>
        It may have been copied with something extra on the end. Try opening it again from the message it came in.
      </Text>
      <Button title="Go to My parties" onPress={goHome} />
    </Screen>
  )
}
