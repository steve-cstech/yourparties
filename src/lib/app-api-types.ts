// The native app's API contract (/api/app/v1/*): response shapes shared by the route
// handlers and the Expo app (mobile/src/api.ts). Types only, no imports, so the app
// can import it without bundling anything (test/unit/app-shared-modules.test.ts).
//
// The API is additive only: old app builds stay in the wild, so a field may be
// added but never removed or changed in meaning.

/** Every error: a stable code for the app to branch on, and a message to show. */
export interface AppErrorBody {
  error: string
  message: string
  issues?: { field: string; message: string }[]
}

/** GET /config */
export interface AppConfig {
  minAppVersion: string
  signIn: { google: boolean; appleWeb: boolean; appleNative: boolean }
  /** Store listings, for the "please update" screen; null until each listing exists. */
  storeUrls: { ios: string | null; android: string | null }
}

/** POST /auth/email/confirm, /auth/exchange and /auth/apple */
export interface AppSessionResult {
  session: string
  email: string
}

/** POST /auth/apple/nonce */
export interface AppAppleNonce {
  nonce: string
}

/** One party in GET /me: the same row as My parties on the web (never a host link). */
export interface AppOwnedParty {
  title: string
  guest_slug: string
  starts_at: string | null
  going_count: number
  open_items: number
  photo_count: number
}

/** GET /me */
export interface AppMe {
  email: string
  parties: AppOwnedParty[]
}

/** POST /me/attach */
export interface AppAttachResult {
  ok: true
  alreadySaved: boolean
}

/** POST /parties */
export interface AppCreatedParty {
  slug: string
  hostToken: string
  guestUrl: string
  hostUrl: string
}

/** DELETE /me */
export interface AppDeleteResult {
  ok: true
  partiesDeleted: number
  appleManual: boolean
}

/** GET /parties/by-link: what a held host link points at */
export interface AppHostLinkParty {
  slug: string
  title: string
}

/** POST and PATCH /devices: whether this phone gets notifications */
export interface AppDevice {
  enabled: boolean
}

/** POST /auth/email/request, /auth/sign-out, and the host op routes */
export interface AppOk {
  ok: true
  // A host op that succeeded with something to tell the host. Absent otherwise.
  notice?: string
}

// GET /parties/[slug]/host returns a HostView; its parts are re-exported so the app
// can name them. Type-only, so nothing is bundled.
export type {
  HostView,
  HostItemView,
  HostClaimView,
  HostRsvpView,
  HostSongView,
  ItemView,
  ClaimView,
  RsvpView,
  SongView,
  PhotoView,
  HostPhotoView,
  AnnouncementAdminView,
  HostPartyDetails,
  RemindNextYearView,
  AccountState,
  TemplateKey,
} from './types'
