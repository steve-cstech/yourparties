import * as WebBrowser from 'expo-web-browser'
import { Platform } from 'react-native'
import { SITE_URL } from './config'
import { SLUG_RE } from './secure'

// A host secret is 256 random bits, base64url (src/lib/tokens.ts).
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

// The server's own slug shape (SLUG_PATTERN in src/lib/tokens.ts, which the app
// can't import). Wider than SLUG_RE, so an owned party with an older hand-picked
// slug still opens, but it has no slash, dot, "?", "#" or "%": a party address
// taken from a link can't turn into a different API path carrying the sign-in.
export const PARTY_SLUG_RE = /^[A-Za-z0-9_-]{1,40}$/
export const isPartySlug = (slug: unknown): slug is string => typeof slug === 'string' && PARTY_SLUG_RE.test(slug)

// Pure: the only gate between a URL's params and the Keychain. Seeded demo slugs
// ("sunny-bbq") and anything with a slash fail SLUG_RE, so nothing odd is stored.
export function captureHostLink(params: { slug?: string; token?: string }): { slug: string; hostToken: string } | null {
  const { slug, token } = params
  if (typeof slug !== 'string' || typeof token !== 'string') return null
  if (!SLUG_RE.test(slug) || !TOKEN_RE.test(token)) return null
  return { slug, hostToken: token }
}

// A party's host link: the private URL that controls it. Never shown to guests.
export const hostUrlFor = (slug: string, hostToken: string) => `${SITE_URL}/p/${slug}/host/${hostToken}`

// "See what guests see": the web drops the host cookie in the browser openOnWeb
// opens, then shows the guest page, so that look isn't counted as a guest's. It
// carries the host link, so open it only through openOnWeb.
export const guestPreviewUrlFor = (slug: string, hostToken: string) => `${hostUrlFor(slug, hostToken)}/preview`

// What a screen says when openOnWeb couldn't open a page (on Android, no browser it
// could keep a host link in).
export const NO_BROWSER = "Couldn't open a web browser on this phone."

// A host link (/p/<slug>/host/<token>) or a /created/<token> page: the URLs the app
// claims as app links, whose address is the host secret.
const HOST_SECRET_URL = /^https?:\/\/[^/]+\/(p\/[^/?#]+\/host\/[^/?#]+|created\/[^/?#]+)/
const carriesHostSecret = (url: string) => HOST_SECRET_URL.test(url)

// The browser to name on Android: the one the phone prefers, else the first that
// supports Custom Tabs. Null when there is none (or the phone won't say).
async function androidBrowser(): Promise<string | null> {
  try {
    const found = await WebBrowser.getCustomTabsSupportingBrowsersAsync()
    return found.preferredBrowserPackage || found.browserPackages.find((p) => found.servicePackages.includes(p)) || null
  } catch {
    return null
  }
}

// The one way the app opens a web page; false when it wasn't opened. Never
// Linking.openURL. iOS: SFSafariViewController, which never hands a universal link
// to an app. Android: a Custom Tab that names its browser, because one that doesn't
// is a plain "view this link" request, which the app answers itself for its own
// host links (so "Open on the web" reopened the app) and which Android 11 and below
// may offer to any other app claiming the site. With no browser to name, a host
// link isn't opened at all; a page with no secret in it opens as before.
export async function openOnWeb(url: string): Promise<boolean> {
  if (Platform.OS !== 'android') {
    await WebBrowser.openBrowserAsync(url)
    return true
  }
  const browserPackage = await androidBrowser()
  if (browserPackage) await WebBrowser.openBrowserAsync(url, { browserPackage })
  else if (carriesHostSecret(url)) return false
  else await WebBrowser.openBrowserAsync(url)
  return true
}
