import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { storeLinks } from '@/lib/store-links'

const KEYS = ['APP_STORE_URL_IOS', 'APP_STORE_URL_ANDROID'] as const
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

describe('storeLinks', () => {
  it('reads an unset or blank link as null, so no badge or update button shows for that store', () => {
    delete process.env.APP_STORE_URL_IOS
    process.env.APP_STORE_URL_ANDROID = '   '
    expect(storeLinks()).toEqual({ ios: null, android: null })
  })

  it('returns a set link trimmed', () => {
    process.env.APP_STORE_URL_ANDROID = ' https://play.google.com/store/apps/details?id=com.yourparties.app '
    expect(storeLinks().android).toBe('https://play.google.com/store/apps/details?id=com.yourparties.app')
  })

  it('the landing page shows each badge only when its store link is set', () => {
    const page = readFileSync('src/app/page.tsx', 'utf8')
    expect(page).toMatch(/\{stores\.ios \? \(\s*<a href=\{stores\.ios\}/)
    expect(page).toMatch(/\{stores\.android \? \(\s*<a href=\{stores\.android\}/)
  })
})
