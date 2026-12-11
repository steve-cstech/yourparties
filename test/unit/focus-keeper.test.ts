import { describe, expect, it } from 'vitest'
import { focusStep, targetState } from '@/lib/focus-keeper'

describe('focusStep', () => {
  it('waits while the origin is still in the page (Safari never focused it, so "connected" is the signal)', () => {
    expect(focusStep({ originConnected: true, focusElsewhere: false, target: 'ready' })).toBe('wait')
    expect(focusStep({ originConnected: true, focusElsewhere: false, target: 'missing' })).toBe('wait')
  })

  it('focuses the target once the origin has gone', () => {
    expect(focusStep({ originConnected: false, focusElsewhere: false, target: 'ready' })).toBe('focus')
  })

  it('waits while the target is briefly disabled (its own save still pending)', () => {
    expect(focusStep({ originConnected: false, focusElsewhere: false, target: 'disabled' })).toBe('wait')
  })

  it('gives up when there is nothing to land on', () => {
    expect(focusStep({ originConnected: false, focusElsewhere: false, target: 'missing' })).toBe('clear')
  })

  it('never pulls focus back from somewhere the guest has moved to', () => {
    for (const originConnected of [true, false]) {
      for (const target of ['ready', 'disabled', 'missing'] as const) {
        expect(focusStep({ originConnected, focusElsewhere: true, target })).toBe('clear')
      }
    }
  })
})

describe('targetState', () => {
  it('is missing for no element or a detached one', () => {
    expect(targetState(null)).toBe('missing')
    expect(targetState({ isConnected: false })).toBe('missing')
  })

  it('is disabled for a disabled control or one inside an inert/hidden ancestor', () => {
    expect(targetState({ isConnected: true, disabled: true })).toBe('disabled')
    expect(targetState({ isConnected: true }, true)).toBe('disabled')
  })

  it('is ready otherwise (aria-disabled keeps focus, so it does not count)', () => {
    expect(targetState({ isConnected: true })).toBe('ready')
    expect(targetState({ isConnected: true, disabled: false })).toBe('ready')
  })
})
