// SDK 58 changed the default fingerprint preset. Pinning it keeps the runtime version
// (runtimeVersion.policy = 'fingerprint' in app.json) from shifting under an SDK bump,
// which would silently stop OTA updates reaching existing binaries.
/** @type {import('expo/fingerprint').Config} */
module.exports = {
  preset: 'balanced',
}
