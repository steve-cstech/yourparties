// The app's store listings, from env, each null while unset: the App Store URL
// needs the numeric app id, which only exists once Apple has approved the app.
// Read at request time (not inlined), so setting one and redeploying is enough.
// One copy for both readers: the app's update screen (GET /api/app/v1/config)
// and the landing page's store badges, which show only the stores that are set.
export type StoreLinks = { ios: string | null; android: string | null }

const storeUrl = (name: string): string | null => {
  const v = process.env[name]?.trim()
  return v ? v : null
}

export function storeLinks(): StoreLinks {
  return { ios: storeUrl('APP_STORE_URL_IOS'), android: storeUrl('APP_STORE_URL_ANDROID') }
}
