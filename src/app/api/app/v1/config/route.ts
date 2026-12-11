import { APP_MIN_VERSION, appJson, appRoute } from '@/lib/app-api'
import type { AppConfig } from '@/lib/app-api-types'
import { appleEnabled, appleNativeEnabled, googleEnabled } from '@/lib/social-auth'
import { storeLinks } from '@/lib/store-links'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET /api/app/v1/config — read at launch. minAppVersion makes an old build ask
// for an update (storeUrls say where); signIn lists the sign-in methods that are
// switched on, so the app hides an inert button the way /signin does.
export const GET = appRoute(async () =>
  appJson({
    minAppVersion: APP_MIN_VERSION,
    signIn: { google: googleEnabled(), appleWeb: appleEnabled(), appleNative: appleNativeEnabled() },
    // Served rather than built into the app, so a build already in the wild can
    // be pointed at the store without a release.
    storeUrls: storeLinks(),
  } satisfies AppConfig),
)
