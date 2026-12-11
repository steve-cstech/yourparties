/// <reference types="node" />
import fs from 'fs'
import path from 'path'

const root = path.join(__dirname, '..')

export const cfg = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo

/** The `[name, options]` tuple for a plugin; fails when it is listed as a bare string. */
export function plugin(name: string): [string, Record<string, unknown>] {
  const entry = cfg.plugins.find((p: string | [string, unknown]) => (Array.isArray(p) ? p[0] : p) === name)
  if (!Array.isArray(entry)) throw new Error(`plugin ${name} is missing or has no options`)
  return entry as [string, Record<string, unknown>]
}

/** Width, height and colour type from a PNG's IHDR chunk (2 = RGB, 6 = RGBA). */
export function pngInfo(file: string): { width: number; height: number; colorType: number } {
  const b = fs.readFileSync(`${root}/${file}`)
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colorType: b[25] }
}

test('the iOS marketing icon is 1024 square with no alpha', () => {
  expect(cfg.icon).toBe('./assets/icon.png')
  expect(pngInfo('assets/icon.png')).toEqual({ width: 1024, height: 1024, colorType: 2 })
})
test('Android has an adaptive icon on the brand background', () => {
  expect(cfg.android.adaptiveIcon).toEqual({ foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#f2ede7' })
  expect(pngInfo('assets/adaptive-icon.png')).toMatchObject({ width: 1024, height: 1024, colorType: 6 })
})
test('notifications have a monochrome icon and the brand colour', () => {
  const [, opts] = plugin('expo-notifications')
  expect(opts).toEqual({ icon: './assets/notification-icon.png', color: '#b42a24' })
  expect(pngInfo('assets/notification-icon.png')).toMatchObject({ width: 96, height: 96, colorType: 6 })
})
test('the splash shows the mark on the brand background', () => {
  const [, opts] = plugin('expo-splash-screen')
  expect(opts).toMatchObject({ image: './assets/splash-icon.png', backgroundColor: '#f2ede7', imageWidth: 200 })
})

test('the privacy manifest declares every reason the bundled pods declare, and no tracking', () => {
  const m = cfg.ios.privacyManifests
  expect(m.NSPrivacyTracking).toBe(false)
  expect(m.NSPrivacyTrackingDomains).toEqual([])
  const byType = Object.fromEntries(
    m.NSPrivacyAccessedAPITypes.map((t: any) => [t.NSPrivacyAccessedAPIType, [...t.NSPrivacyAccessedAPITypeReasons].sort()]),
  )
  expect(byType).toEqual({
    NSPrivacyAccessedAPICategoryFileTimestamp: ['0A2A.1', '3B52.1', 'C617.1'],
    NSPrivacyAccessedAPICategoryUserDefaults: ['CA92.1'],
    NSPrivacyAccessedAPICategorySystemBootTime: ['35F9.1'],
    NSPrivacyAccessedAPICategoryDiskSpace: ['85F4.1', 'E174.1'],
  })
})
test('every reason in a bundled PrivacyInfo.xcprivacy is declared in app.json', () => {
  // dev-client only pods and example apps never ship in a store build
  const skip = (p: string) => /(^|\/)example(\/|$)/.test(p) || /(^|\/)expo-dev-[^/]*(\/|$)/.test(p)
  const found: string[] = []
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${e.name}`
      if (skip(path.relative(root, p))) continue
      if (e.isDirectory()) walk(p)
      else if (e.name === 'PrivacyInfo.xcprivacy') found.push(p)
    }
  }
  walk(path.join(root, 'node_modules'))
  expect(found.length).toBeGreaterThan(0)
  const declared = new Set<string>()
  for (const t of cfg.ios.privacyManifests.NSPrivacyAccessedAPITypes)
    for (const r of t.NSPrivacyAccessedAPITypeReasons) declared.add(`${t.NSPrivacyAccessedAPIType}:${r}`)
  const missing: string[] = []
  for (const file of found) {
    const xml = fs.readFileSync(file, 'utf8')
    for (const block of xml.matchAll(
      /<key>NSPrivacyAccessedAPIType<\/key>\s*<string>([^<]+)<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>([\s\S]*?)<\/array>/g,
    ))
      for (const r of block[2].matchAll(/<string>([^<]+)<\/string>/g))
        if (!declared.has(`${block[1]}:${r[1]}`)) missing.push(`${block[1]}:${r[1]} (${path.relative(root, file)})`)
  }
  expect(missing).toEqual([])
})
test('the collected data types match docs/store/privacy-answers.md', () => {
  const types = cfg.ios.privacyManifests.NSPrivacyCollectedDataTypes.map((d: any) => d.NSPrivacyCollectedDataType).sort()
  expect(types).toEqual([
    // The EAS Update install id sent to Expo on each update check: not linked to the
    // user (decided 2026-11-23, docs/store/privacy-answers.md).
    'NSPrivacyCollectedDataTypeDeviceID',
    'NSPrivacyCollectedDataTypeEmailAddress',
    // Guests' food needs, shown to the host (Have we got enough?): a nut allergy is
    // health, halal and kosher are religious belief (decided 2026-11-22).
    'NSPrivacyCollectedDataTypeHealth',
    'NSPrivacyCollectedDataTypeName',
    'NSPrivacyCollectedDataTypeOtherUserContent',
    'NSPrivacyCollectedDataTypePhotosorVideos',
    'NSPrivacyCollectedDataTypeProductInteraction',
    'NSPrivacyCollectedDataTypeSensitiveInfo',
    'NSPrivacyCollectedDataTypeUserID',
  ])
  for (const d of cfg.ios.privacyManifests.NSPrivacyCollectedDataTypes) {
    expect(d.NSPrivacyCollectedDataTypeLinked).toBe(d.NSPrivacyCollectedDataType !== 'NSPrivacyCollectedDataTypeDeviceID')
    expect(d.NSPrivacyCollectedDataTypeTracking).toBe(false)
    // The email address is also used for the owner's opt-in "Remind me next year"
    // email, declared as marketing (decided 2026-11-21, docs/store/privacy-answers.md).
    expect(d.NSPrivacyCollectedDataTypePurposes).toEqual(
      d.NSPrivacyCollectedDataType === 'NSPrivacyCollectedDataTypeProductInteraction'
        ? ['NSPrivacyCollectedDataTypePurposeAnalytics']
        : d.NSPrivacyCollectedDataType === 'NSPrivacyCollectedDataTypeEmailAddress'
          ? ['NSPrivacyCollectedDataTypePurposeAppFunctionality', 'NSPrivacyCollectedDataTypePurposeDeveloperAdvertising']
          : ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
    )
  }
})
test('Android blocks the permissions the app never uses', () => {
  expect([...cfg.android.blockedPermissions].sort()).toEqual([
    'android.permission.CAMERA',
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.RECORD_AUDIO',
    'android.permission.SYSTEM_ALERT_WINDOW',
    'android.permission.WRITE_EXTERNAL_STORAGE',
  ])
})
test('no Face ID usage string, since the app never asks for biometrics', () => {
  expect(plugin('expo-secure-store')[1]).toMatchObject({ faceIDPermission: false })
})
test('ATS is on (https only) apart from local networking for dev builds', () => {
  expect(cfg.ios.infoPlist.NSAppTransportSecurity).toEqual({ NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true })
})
test('portrait is optional on Android, so Play does not hide the app from landscape-only devices', () => {
  expect(cfg.orientation).toBe('portrait')
  expect(cfg.plugins).toContain('./plugins/portrait-optional')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { markPortraitOptional } = require('../plugins/portrait-optional')
  const portrait = (m: { manifest: Record<string, { $: Record<string, string> }[]> }) =>
    m.manifest['uses-feature'].filter((f) => f.$['android:name'] === 'android.hardware.screen.portrait')
  const fresh = markPortraitOptional({ manifest: { $: {} } })
  expect(portrait(fresh)).toEqual([{ $: { 'android:name': 'android.hardware.screen.portrait', 'android:required': 'false' } }])
  // Running twice, or over a manifest that already requires it, leaves one optional entry.
  const required = { manifest: { 'uses-feature': [{ $: { 'android:name': 'android.hardware.screen.portrait', 'android:required': 'true' } }] } }
  expect(portrait(markPortraitOptional(markPortraitOptional(required)))).toEqual(portrait(fresh))
})
