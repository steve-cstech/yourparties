import { act, render, screen, waitFor } from '@testing-library/react-native'
import { AppState, Text } from 'react-native'
import type { Api } from '../src/api'
import { ConfigProvider, useConfig } from '../src/config-provider'

// /config is read once at launch. An old build is told to update, with a store
// button only when that platform's link exists. Anything else — a failed fetch, a
// version that won't parse — fails open: the app carries on.

const config = (over: Record<string, unknown> = {}) => ({
  minAppVersion: '0.1.0',
  signIn: { google: true, appleWeb: false, appleNative: true },
  storeUrls: { ios: null, android: null },
  ...over,
})

function Child() {
  const { signIn } = useConfig()
  return <Text>{signIn === null ? 'no config' : `google:${signIn.google}`}</Text>
}

test('a failed config fetch does not block the app', async () => {
  const api = { config: jest.fn(async () => { throw new Error('offline') }) }
  await render(
    <ConfigProvider api={api as unknown as Api} appVersion="0.1.0">
      <Child />
    </ConfigProvider>,
  )
  expect(await screen.findByText('no config')).toBeTruthy()
  expect(screen.queryByText(/update/i)).toBeNull()
})

test('a current build renders its children with the sign-in config', async () => {
  const api = { config: jest.fn(async () => config()) }
  await render(
    <ConfigProvider api={api as unknown as Api} appVersion="0.1.0">
      <Child />
    </ConfigProvider>,
  )
  expect(await screen.findByText('google:true')).toBeTruthy()
})

test('an old build sees the update screen, and no store button without a link', async () => {
  const api = { config: jest.fn(async () => config({ minAppVersion: '0.2.0' })) }
  await render(
    <ConfigProvider api={api as unknown as Api} appVersion="0.1.0" platform="ios">
      <Child />
    </ConfigProvider>,
  )
  expect(await screen.findByText(/please update/i)).toBeTruthy()
  expect(screen.queryByText('google:true')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})

test("an old build gets a store button when its platform's link exists", async () => {
  const api = { config: jest.fn(async () => config({ minAppVersion: '0.2.0', storeUrls: { ios: 'https://apps.apple.com/app/id1', android: null } })) }
  await render(
    <ConfigProvider api={api as unknown as Api} appVersion="0.1.0" platform="ios">
      <Child />
    </ConfigProvider>,
  )
  expect(await screen.findByRole('button')).toBeTruthy()
})

test('a server that cannot say the version blocks nobody', async () => {
  const api = { config: jest.fn(async () => config({ minAppVersion: 'soon' })) }
  await render(
    <ConfigProvider api={api as unknown as Api} appVersion="0.1.0">
      <Child />
    </ConfigProvider>,
  )
  expect(await screen.findByText('google:true')).toBeTruthy()
})

// A failed fetch fails open, but sign-in with Google or Apple needs the config, so
// coming back to the app tries again instead of waiting for a restart.
describe('after a failed fetch', () => {
  let onChange: (s: string) => void = () => {}
  const remove = jest.fn()
  beforeEach(() => {
    remove.mockClear()
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, h: (s: string) => void) => {
      onChange = h
      return { remove }
    }) as never)
  })
  afterEach(() => jest.restoreAllMocks())

  test('returning to the app fetches /config again and brings sign-in back', async () => {
    const fetchConfig = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(config())
    await render(
      <ConfigProvider api={{ config: fetchConfig } as unknown as Api} appVersion="0.1.0">
        <Child />
      </ConfigProvider>,
    )
    expect(await screen.findByText('no config')).toBeTruthy()
    await act(async () => onChange('active'))
    expect(await screen.findByText('google:true')).toBeTruthy()
    expect(fetchConfig).toHaveBeenCalledTimes(2)
  })

  test('a retry that fails too stays failed, and the next return tries again', async () => {
    const fetchConfig = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(config())
    await render(
      <ConfigProvider api={{ config: fetchConfig } as unknown as Api} appVersion="0.1.0">
        <Child />
      </ConfigProvider>,
    )
    await screen.findByText('no config')
    await act(async () => onChange('active'))
    await waitFor(() => expect(fetchConfig).toHaveBeenCalledTimes(2))
    expect(screen.getByText('no config')).toBeTruthy()
    await act(async () => onChange('active'))
    expect(await screen.findByText('google:true')).toBeTruthy()
  })

  test('background and inactive do not retry', async () => {
    const fetchConfig = jest.fn().mockRejectedValue(new Error('offline'))
    await render(
      <ConfigProvider api={{ config: fetchConfig } as unknown as Api} appVersion="0.1.0">
        <Child />
      </ConfigProvider>,
    )
    await screen.findByText('no config')
    await act(async () => onChange('background'))
    await act(async () => onChange('inactive'))
    expect(fetchConfig).toHaveBeenCalledTimes(1)
  })

  test('a retry that hangs gives up after the same timeout', async () => {
    jest.useFakeTimers()
    try {
      const fetchConfig = jest.fn().mockRejectedValueOnce(new Error('offline')).mockReturnValue(new Promise(() => {}))
      await render(
        <ConfigProvider api={{ config: fetchConfig } as unknown as Api} appVersion="0.1.0">
          <Child />
        </ConfigProvider>,
      )
      await screen.findByText('no config')
      await act(async () => onChange('active'))
      expect(fetchConfig).toHaveBeenCalledTimes(2)
      await act(async () => jest.advanceTimersByTime(8_001))
      // Failed again, so the next return tries a third time.
      await act(async () => onChange('active'))
      expect(fetchConfig).toHaveBeenCalledTimes(3)
    } finally {
      jest.useRealTimers()
    }
  })

  test('a ready config is not fetched again on return', async () => {
    const fetchConfig = jest.fn(async () => config())
    await render(
      <ConfigProvider api={{ config: fetchConfig } as unknown as Api} appVersion="0.1.0">
        <Child />
      </ConfigProvider>,
    )
    await screen.findByText('google:true')
    await act(async () => onChange('active'))
    expect(fetchConfig).toHaveBeenCalledTimes(1)
  })
})
