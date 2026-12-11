/// <reference types="node" />
import fs from 'fs'
import path from 'path'
import { isOlderVersion, versionLabel } from '../src/version'

// The update gate must fail open: only a clearly older build is blocked.
test('an older build is older; equal, newer and malformed are not', () => {
  expect(isOlderVersion('0.1.0', '0.2.0')).toBe(true)
  expect(isOlderVersion('1.9.0', '1.10.0')).toBe(true)
  expect(isOlderVersion('1.10.0', '1.9.0')).toBe(false)
  expect(isOlderVersion('1.2.3', '1.2.3')).toBe(false)
  expect(isOlderVersion('2.0.0', '1.99.99')).toBe(false)
  expect(isOlderVersion(undefined, '1.0.0')).toBe(false)
  expect(isOlderVersion('1.0.0', 'latest')).toBe(false)
  expect(isOlderVersion('1.0', '1.0.1')).toBe(false)
})

test('app.json and package.json agree on the launch version, and it is not below the server minimum', () => {
  const app = JSON.parse(fs.readFileSync(path.join(__dirname, '../app.json'), 'utf8')).expo.version
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8')).version
  const min = /APP_MIN_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(__dirname, '../../src/lib/app-api.ts'), 'utf8'))![1]
  expect(app).toBe('1.0.1')
  expect(pkg).toBe(app)
  expect(isOlderVersion(app, min)).toBe(false)
})

test('the version line names an over-the-air update, never the one built in', () => {
  expect(versionLabel('1.0.1', null, true)).toBe('YourParties 1.0.1')
  expect(versionLabel('1.0.1', '0a1b2c3d-4e5f-6789-abcd-ef0123456789', true)).toBe('YourParties 1.0.1')
  expect(versionLabel('1.0.1', '0a1b2c3d-4e5f-6789-abcd-ef0123456789', false)).toBe('YourParties 1.0.1 · update 0a1b2c3d')
  expect(versionLabel(undefined, null, true)).toBe('YourParties')
})
