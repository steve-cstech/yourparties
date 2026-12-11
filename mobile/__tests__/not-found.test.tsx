import { Text } from 'react-native'
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library'
import NotFound from '../app/+not-found'

// A host link with extra text on the end matches no route. expo-router's own
// "not found" screen prints the whole address, host secret included; ours never
// shows the address and leads back to My parties.
const TOKEN = 'h'.repeat(43)
const routes = {
  index: () => <Text>My parties</Text>,
  'p/[slug]/host/[token]': () => <Text>Host link</Text>,
}
const LONG_LINK = `/p/abcdefghij/host/${TOKEN}/extra`

// Everything rendered, as one string: text, labels and props alike.
const visibleText = () => JSON.stringify(screen.toJSON())

test("expo-router's built-in screen would show the host secret (why +not-found exists)", async () => {
  await renderRouter(routes, { initialUrl: LONG_LINK })
  expect(visibleText()).toContain(TOKEN)
})

test('an unmatched link shows a calm message, never the address, and goes back to My parties', async () => {
  await renderRouter({ ...routes, '+not-found': NotFound }, { initialUrl: LONG_LINK })
  expect(await screen.findByText("We don't recognise that link")).toBeTruthy()
  expect(visibleText()).not.toContain(TOKEN)
  expect(visibleText()).not.toContain('abcdefghij')
  await fireEvent.press(screen.getByRole('button', { name: 'Go to My parties' }))
  expect(await screen.findByText('My parties')).toBeTruthy()
})
