import { Platform } from 'react-native'

jest.mock('expo-web-browser', () => ({
  openBrowserAsync: jest.fn(async () => ({ type: 'opened' })),
  getCustomTabsSupportingBrowsersAsync: jest.fn(),
}))

import * as WebBrowser from 'expo-web-browser'
import { SITE_URL } from '../src/config'
import { guestPreviewUrlFor, openOnWeb } from '../src/links'

const open = jest.mocked(WebBrowser.openBrowserAsync)
const browsers = jest.mocked(WebBrowser.getCustomTabsSupportingBrowsersAsync)
const HOST_LINK = `${SITE_URL}/p/abcdefghij/host/${'h'.repeat(43)}`

beforeEach(() => {
  open.mockClear()
  browsers.mockReset()
})

// SFSafariViewController never hands a universal link to an app, so iOS is as before.
test('on iOS the page opens in the in-app Safari view', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios')
  expect(await openOnWeb(HOST_LINK)).toBe(true)
  expect(open).toHaveBeenCalledWith(HOST_LINK)
  expect(browsers).not.toHaveBeenCalled()
})

// On Android a Custom Tab with no browser named is a plain "view this https link"
// request, which the app itself answers for its own host links (or, on Android 11
// and below, any app claiming the site may be offered). Naming the browser keeps
// the link in it.
describe('on Android', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android')
  })

  test('the host link opens in the preferred browser, named, so it cannot come back to the app', async () => {
    browsers.mockResolvedValue({
      browserPackages: ['com.android.chrome', 'org.mozilla.firefox'],
      servicePackages: ['com.android.chrome', 'org.mozilla.firefox'],
      preferredBrowserPackage: 'org.mozilla.firefox',
      defaultBrowserPackage: 'org.mozilla.firefox',
    })
    expect(await openOnWeb(HOST_LINK)).toBe(true)
    expect(open).toHaveBeenCalledWith(HOST_LINK, { browserPackage: 'org.mozilla.firefox' })
  })

  test('with no preferred browser, the first that supports Custom Tabs is named', async () => {
    browsers.mockResolvedValue({
      browserPackages: ['com.example.notabrowser', 'com.android.chrome'],
      servicePackages: ['com.android.chrome'],
    })
    expect(await openOnWeb(HOST_LINK)).toBe(true)
    expect(open).toHaveBeenCalledWith(HOST_LINK, { browserPackage: 'com.android.chrome' })
  })

  test('with no browser to name, a host link is not opened at all', async () => {
    browsers.mockResolvedValue({ browserPackages: [], servicePackages: [] })
    expect(await openOnWeb(HOST_LINK)).toBe(false)
    expect(await openOnWeb(`${SITE_URL}/created/${'h'.repeat(43)}`)).toBe(false)
    // The share screen's "See what guests see" carries the host link too.
    expect(await openOnWeb(guestPreviewUrlFor('abcdefghij', 'h'.repeat(43)))).toBe(false)
    expect(open).not.toHaveBeenCalled()
  })

  test('with no browser to name, a page with no secret in it still opens', async () => {
    browsers.mockRejectedValue(new Error('no package manager'))
    expect(await openOnWeb(`${SITE_URL}/privacy`)).toBe(true)
    expect(open).toHaveBeenCalledWith(`${SITE_URL}/privacy`)
  })
})
