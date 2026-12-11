// The app is portrait-only (`orientation` in app.json), which locks the activity's
// screenOrientation. Google Play reads that lock as an implied *required*
// `android.hardware.screen.portrait` feature and hides the app from devices that can't
// hold a portrait screen (some Chromebooks, TVs, XR headsets), with a warning on every
// release. Declaring the feature as optional keeps the lock on phones and lets those
// devices install it too.
const { withAndroidManifest } = require('expo/config-plugins')

const FEATURE = 'android.hardware.screen.portrait'

/** Adds `<uses-feature android:name=FEATURE android:required="false"/>`, once. */
function markPortraitOptional(manifest) {
  const root = manifest.manifest
  const features = (root['uses-feature'] ??= [])
  const existing = features.find((f) => f.$?.['android:name'] === FEATURE)
  if (existing) existing.$['android:required'] = 'false'
  else features.push({ $: { 'android:name': FEATURE, 'android:required': 'false' } })
  return manifest
}

const withPortraitOptional = (config) =>
  withAndroidManifest(config, (cfg) => {
    cfg.modResults = markPortraitOptional(cfg.modResults)
    return cfg
  })

module.exports = withPortraitOptional
module.exports.markPortraitOptional = markPortraitOptional
