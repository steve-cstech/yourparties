import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The runner has no DOM, so the mobile sheet's modal contract is pinned on the
// source (like app-api-no-cookies.test.ts); its behaviour is checked in a browser.
const src = readFileSync(fileURLToPath(new URL('../../src/components/IconPicker.tsx', import.meta.url)), 'utf8')
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

describe('IconPicker mobile sheet', () => {
  it('is a <dialog> opened with showModal(), named by its title', () => {
    expect(code).toMatch(/<dialog[\s\S]*?className="icon-pick__dialog"/)
    expect(code).toContain('.showModal()')
    expect(code).toMatch(/<dialog[\s\S]*?aria-labelledby=\{titleId\}/)
  })

  it('runs its own exit on Esc / back instead of the browser closing it', () => {
    expect(code).toMatch(/onCancel=\{onCancel\}/)
    expect(code).toMatch(/const onCancel[\s\S]*?preventDefault\(\)/)
    expect(code).toMatch(/onClose=\{onDialogClose\}/)
  })

  it('no longer locks body scroll', () => {
    expect(code).not.toMatch(/body\.style\.overflow/)
  })

  it('has a visible Done button', () => {
    expect(code).toMatch(/className="link-btn icon-pick__done"[\s\S]*?Done/)
  })

  it('keeps the trigger focusable while busy (aria-disabled, not disabled)', () => {
    expect(code).toMatch(/aria-disabled=\{disabled \|\| undefined\}/)
    expect(code).not.toMatch(/\sdisabled=\{disabled\}/)
    expect(code).toMatch(/aria-haspopup=\{mobile \? 'dialog' : 'listbox'\}/)
  })

  it('leaves outside-dismissal to the desktop popover', () => {
    expect(code).toMatch(/useDismiss\(open && !mobile,/)
  })
})
