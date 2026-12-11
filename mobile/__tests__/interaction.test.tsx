import '@testing-library/react-native/matchers'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native'
import { createRef, useEffect, type ReactNode } from 'react'
import * as RN from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { FeedbackProvider, useFeedback } from '../src/feedback'
import { hideRemoved, useGuard, useOptimistic } from '../src/host-view'
import { BottomSheet } from '../src/sheet'
import { Screen, Segmented, TextLink } from '../src/ui'
import { Tappable } from '../src/tappable'
import { hostViewFixture } from '../test-utils/host-view-fixture'

const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const inSafeArea = ({ children }: { children: ReactNode }) => (
  <SafeAreaProvider initialMetrics={metrics}>{children}</SafeAreaProvider>
)

describe('press feedback', () => {
  test('a disabled Tappable is drawn dimmed and ignores presses', async () => {
    const onPress = jest.fn()
    await render(
      <Tappable accessibilityRole="button" accessibilityLabel="Go" disabled onPress={onPress}>
        <RN.Text>Go</RN.Text>
      </Tappable>,
    )
    await fireEvent.press(screen.getByRole('button', { name: 'Go' }))
    expect(onPress).not.toHaveBeenCalled()
  })

  test('a text link reaches a 44pt target through its hit slop', async () => {
    await render(<TextLink label="Remove" onPress={() => {}} />)
    const slop = screen.getByRole('button', { name: 'Remove' }).props.hitSlop
    expect(slop.top + slop.bottom + 20).toBeGreaterThanOrEqual(44)
  })

  test('the segmented control selects one tab and ignores a tap on the current one', async () => {
    const onChange = jest.fn()
    await render(<Segmented options={['A', 'B'] as const} value="A" onChange={onChange} />)
    expect(screen.getByRole('tab', { name: 'A' })).toBeSelected()
    await fireEvent.press(screen.getByRole('tab', { name: 'A' }))
    expect(onChange).not.toHaveBeenCalled()
    await fireEvent.press(screen.getByRole('tab', { name: 'B' }))
    expect(onChange).toHaveBeenCalledWith('B')
  })
})

describe('per-control busy', () => {
  test('a key in flight ignores its own second tap but not another key', async () => {
    const { result } = await renderHook(() => useGuard<string>())
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const runs: string[] = []
    let first!: Promise<unknown>
    await act(async () => {
      first = result.current.guard('cover', async () => {
        runs.push('cover')
        await gate
      })
    })
    expect(result.current.isBusy('cover')).toBe(true)
    await act(async () => {
      await result.current.guard('cover', async () => void runs.push('cover again'))
      await result.current.guard('details', async () => void runs.push('details'))
    })
    expect(runs).toEqual(['cover', 'details'])
    expect(result.current.isBusy('details')).toBe(false)
    await act(async () => {
      release()
      await first
    })
    expect(result.current.isBusy('cover')).toBe(false)
  })
})

describe('optimistic values', () => {
  test('a pending value holds through reloads carrying earlier taps', async () => {
    const { result, rerender } = await renderHook(({ server }: { server: boolean }) => useOptimistic(server), {
      initialProps: { server: true },
    })
    await act(async () => result.current[1](false))
    await act(async () => result.current[1](true))
    await act(async () => result.current[1](false))
    // Each queued save's reload lands in turn: the switch keeps showing the last tap.
    for (const server of [false, true, false]) {
      await rerender({ server })
      expect(result.current[0]).toBe(false)
    }
  })

  test('reset shows the server value again', async () => {
    const { result } = await renderHook(() => useOptimistic(true))
    await act(async () => result.current[1](false))
    expect(result.current[0]).toBe(false)
    await act(async () => result.current[2]())
    expect(result.current[0]).toBe(true)
  })
})

describe('hiding removed rows', () => {
  test('a hidden claim gives its quantity back to the item, and hidden rows are gone', () => {
    const view = hostViewFixture()
    const item = view.items[0]
    const claim = item.claims[0]
    const out = hideRemoved(view, new Set([`claim:${claim.id}`, `rsvp:${view.rsvps[0].id}`, `ann:${view.announcements[0].id}`]))
    expect(out.items[0].claims).toEqual([])
    expect(out.items[0].remaining).toBe(item.remaining + claim.qty)
    expect(out.rsvps).toHaveLength(view.rsvps.length - 1)
    expect(out.announcements).toHaveLength(0)
    expect(hideRemoved(view, new Set())).toBe(view)
  })

  test("a hidden item leaves the enough card's changes, and a hidden food item un-covers its need", () => {
    const view = hostViewFixture({
      items: [
        ...hostViewFixture().items,
        { id: 'item-veg', name: 'Vegetarian option', qty_needed: 2, remaining: 2, icon: null, claims: [], covers: 'vegetarian' },
      ],
      enough: {
        headcount: 24,
        sizedFor: 24,
        headcountLabel: '24 coming',
        changes: [
          { itemId: 'item-1', name: 'Burgers', from: 4, to: 24, label: 'Burgers 4 → 24' },
          { itemId: 'item-2', name: 'Ice', from: 1, to: 3, label: 'Ice 1 → 3' },
        ],
        summary: '24 coming. Burgers 4 → 24, Ice 1 → 3',
      },
      foodNeeds: {
        needs: [
          { key: 'vegetarian', label: 'Vegetarian', count: 2, names: ['Sam', 'Alex'], itemName: 'Vegetarian option', itemQty: 2, covered: true, summary: 'Vegetarian ×2' },
        ],
        summary: 'Vegetarian ×2',
      },
    })
    const out = hideRemoved(view, new Set(['item:item-1', 'item:item-veg']))
    expect(out.enough?.changes.map((c) => c.itemId)).toEqual(['item-2'])
    expect(out.foodNeeds?.needs[0].covered).toBe(false)
    // Every change hidden: nothing left to propose.
    expect(hideRemoved(view, new Set(['item:item-1', 'item:item-2'])).enough).toBeNull()
    // An old server sends neither: nothing is added.
    const old = hideRemoved(hostViewFixture(), new Set(['item:item-1']))
    expect(old.enough).toBeUndefined()
    expect(old.foodNeeds).toBeUndefined()
  })

  test('a need stays on the list while another item still covers it', () => {
    const veg = (id: string) => ({ id, name: 'Vegetarian option', qty_needed: 2, remaining: 2, icon: null, claims: [], covers: 'vegetarian' as const })
    const view = hostViewFixture({
      items: [...hostViewFixture().items, veg('item-veg'), veg('item-veg-2')],
      foodNeeds: {
        needs: [
          { key: 'vegetarian', label: 'Vegetarian', count: 2, names: ['Sam', 'Alex'], itemName: 'Vegetarian option', itemQty: 2, covered: true, summary: 'Vegetarian ×2' },
        ],
        summary: 'Vegetarian ×2',
      },
    })
    expect(hideRemoved(view, new Set(['item:item-veg'])).foodNeeds?.needs[0].covered).toBe(true)
    expect(hideRemoved(view, new Set(['item:item-veg', 'item:item-veg-2'])).foodNeeds?.needs[0].covered).toBe(false)
  })

  test("a reply or claim waiting on its Undo takes away the cards the server counted it in", () => {
    const view = hostViewFixture({
      enough: {
        headcount: 24,
        sizedFor: 24,
        headcountLabel: '24 coming',
        changes: [{ itemId: 'item-1', name: 'Burgers', from: 4, to: 24, label: 'Burgers 4 → 24' }],
        summary: '24 coming. Burgers 4 → 24',
      },
      foodNeeds: {
        needs: [
          { key: 'vegetarian', label: 'Vegetarian', count: 1, names: ['Sam'], itemName: 'Vegetarian option', itemQty: 1, covered: false, summary: 'Vegetarian ×1' },
        ],
        summary: 'Vegetarian ×1',
      },
    })
    // A reply: both cards counted it (headcount, ticks).
    const noReply = hideRemoved(view, new Set(['rsvp:rsvp-1']))
    expect(noReply.enough).toBeNull()
    expect(noReply.foodNeeds).toBeNull()
    // A claim: only the enough card (its claimed floor); food needs come from replies.
    const noClaim = hideRemoved(view, new Set(['claim:claim-1']))
    expect(noClaim.enough).toBeNull()
    expect(noClaim.foodNeeds).toEqual(view.foodNeeds)
    // An old server sends neither: nothing is added.
    const old = hideRemoved(hostViewFixture(), new Set(['rsvp:rsvp-1', 'claim:claim-1']))
    expect(old.enough).toBeUndefined()
    expect(old.foodNeeds).toBeUndefined()
  })
})

describe('the feedback bar', () => {
  function Harness({ grab }: { grab: (f: ReturnType<typeof useFeedback>) => void }) {
    const f = useFeedback()
    useEffect(() => {
      grab(f)
    })
    return null
  }
  async function mount() {
    let fb!: ReturnType<typeof useFeedback>
    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <FeedbackProvider>
          <Harness grab={(f) => (fb = f)} />
        </FeedbackProvider>
      </SafeAreaProvider>,
    )
    return () => fb
  }

  test("an older action's message can't knock a newer removal's Undo away", async () => {
    const fb = await mount()
    const commit = jest.fn(async () => null)
    let ticket = 0
    await act(async () => {
      ticket = fb().begin()
    })
    await act(async () => fb().remove({ hide: ['song:1'], label: 'Song removed', commit }))
    await act(async () => fb().say('Saved ✓', ticket))
    expect(screen.getByText('Song removed')).toBeTruthy()
    expect(commit).not.toHaveBeenCalled()
  })

  test("a newer action's message replaces the Undo, which sends the delete", async () => {
    const fb = await mount()
    const commit = jest.fn(async () => null)
    await act(async () => fb().remove({ hide: ['song:1'], label: 'Song removed', commit }))
    await act(async () => fb().say('Saved ✓', fb().begin()))
    expect(screen.getByText('Saved ✓')).toBeTruthy()
    expect(commit).toHaveBeenCalledTimes(1)
  })

  test('a second removal sends the first and keeps its own Undo', async () => {
    const fb = await mount()
    const first = jest.fn(async () => null)
    const second = jest.fn(async () => null)
    await act(async () => fb().remove({ hide: ['song:1'], label: 'Song removed', commit: first }))
    await act(async () => fb().remove({ hide: ['ann:1'], label: 'Update deleted', commit: second }))
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
    expect(screen.getByText('Update deleted')).toBeTruthy()
    expect(fb().hidden.has('song:1')).toBe(true)
  })

  // The keyboard (300 tall) must not hide the bar: it rises above it, by the
  // keyboard's height (which already covers the home indicator), and comes back
  // down to the safe area when the keyboard goes.
  test.each([
    ['ios', 'keyboardWillShow', 'keyboardWillHide'],
    ['android', 'keyboardDidShow', 'keyboardDidHide'],
  ] as const)('on %s the bar sits above an open keyboard', async (os, show, hide) => {
    const restoreOS = jest.replaceProperty(RN.Platform, 'OS', os)
    try {
      const fb = await mount()
      await act(async () => fb().say('Update posted ✓', fb().begin()))
      const bottom = () => RN.StyleSheet.flatten(screen.getByTestId('toast-stack').props.style).bottom
      const resting = bottom()
      const emit = (name: string) =>
        act(() => {
          RN.DeviceEventEmitter.emit(name, { endCoordinates: { screenX: 0, screenY: 500, width: 390, height: 300 }, duration: 0, easing: 'keyboard' })
        })
      await emit(show)
      expect(bottom()).toBe(300 + 12)
      await emit(hide)
      expect(bottom()).toBe(resting)
    } finally {
      restoreOS.restore() // even after a failed expectation, so later tests run on the real OS
    }
  })

  test('an error has its own slot and stays', async () => {
    const fb = await mount()
    await act(async () => fb().remove({ hide: ['song:1'], label: 'Song removed', commit: async () => null }))
    await act(async () => fb().fail('No connection'))
    expect(screen.getByTestId('toast-error')).toBeTruthy()
    expect(screen.getByText('Song removed')).toBeTruthy()
  })
})

describe('large text', () => {
  test('the stat tiles go two by two', async () => {
    jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({ width: 390, height: 800, scale: 3, fontScale: 2 })
    const { Overview } = require('../src/dashboard/Overview')
    jest.mock('expo-router', () => ({ router: { push: jest.fn() } }))
    const { SessionProvider } = require('../src/session')
    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <SessionProvider>
          <FeedbackProvider>
            <Overview view={hostViewFixture()} run={async () => null} reload={async () => {}} cap={{}} slug="abcdefghij" notice={null} />
          </FeedbackProvider>
        </SessionProvider>
      </SafeAreaProvider>,
    )
    const tile = screen.getByLabelText('Going: 2')
    expect(RN.StyleSheet.flatten(tile.props.style).width).toBe('50%')
  })
})

describe('the keyboard in a scrolling Screen', () => {
  afterEach(() => jest.restoreAllMocks())

  // The keyboard's top is at 500 and it is 300 tall; the screen has a 34pt home
  // indicator inset, which the IME's height already covers.
  const withInset = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ ...metrics, insets: { ...metrics.insets, bottom: 34 } }}>{children}</SafeAreaProvider>
  )
  const keyboard = (name: 'keyboardDidShow' | 'keyboardDidHide') =>
    act(() => {
      RN.DeviceEventEmitter.emit(name, { endCoordinates: { screenX: 0, screenY: 500, width: 390, height: 300 }, duration: 0, easing: 'keyboard' })
    })
  const paddingBottom = (i: number) =>
    RN.StyleSheet.flatten(screen.getAllByTestId('screen-scroll')[i].props.contentContainerStyle).paddingBottom

  // Two mounted Screens, as the stack keeps them; the focused field is in the first.
  // It sits 900pt down that screen's content, and on screen at 700–780 (fieldTop).
  async function renderTwo(fieldTop = 700) {
    jest.spyOn(global, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0)
      return 0
    })
    const refs = [createRef<RN.ScrollViewInstance>(), createRef<RN.ScrollViewInstance>()]
    await render(
      <>
        {refs.map((ref, i) => (
          <Screen key={i} scroll title={`Screen ${i}`} sticky={<RN.Text>Tabs</RN.Text>} scrollRef={ref}>
            <RN.TextInput accessibilityLabel={`Field ${i}`} />
          </Screen>
        ))}
      </>,
      { wrapper: withInset },
    )
    // Own properties, not jest.spyOn: the mock keeps these methods on a shared
    // prototype, so a spy on one instance would replace them for both.
    const inner = refs.map(() => ({}))
    const scrollTo = refs.map((ref, i) => {
      const list = ref.current as unknown as Record<string, unknown>
      list.getInnerViewRef = () => inner[i]
      list.getNativeScrollRef = () => ({
        measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 0, 390, 800),
      })
      return (list.scrollTo = jest.fn())
    })
    jest.spyOn(RN.TextInput.State, 'currentlyFocusedInput').mockReturnValue({
      measureLayout: (to: unknown, ok: (x: number, y: number, w: number, h: number) => void, fail: () => void) =>
        to === inner[0] ? ok(0, 900, 390, 80) : fail(),
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, fieldTop, 390, 80),
    } as never)
    return scrollTo
  }

  test('only the screen holding the covered field scrolls, just clear of the keyboard', async () => {
    const scrollTo = await renderTwo()
    await keyboard('keyboardDidShow')
    // The field's bottom (900 + 80 + 16) meets the keyboard's top, 500 below the list's.
    expect(scrollTo[0]).toHaveBeenCalledWith({ y: 900 + 80 + 16 - 500, animated: true })
    expect(scrollTo[1]).not.toHaveBeenCalled()
  })

  test('a field the keyboard leaves visible is not scrolled', async () => {
    const scrollTo = await renderTwo(300)
    await keyboard('keyboardDidShow')
    expect(scrollTo[0]).not.toHaveBeenCalled()
  })

  test('on Android only the screen holding the field gains room, less the inset', async () => {
    jest.replaceProperty(RN.Platform, 'OS', 'android')
    await renderTwo()
    const resting = [paddingBottom(0), paddingBottom(1)]
    await keyboard('keyboardDidShow')
    expect(paddingBottom(0)).toBe(resting[0] + 300 - 34)
    expect(paddingBottom(1)).toBe(resting[1])
    await keyboard('keyboardDidHide')
    expect(paddingBottom(0)).toBe(resting[0])
  })

  test('a Screen that does not scroll listens to nothing, and a scrolling one stops on unmount', async () => {
    const addListener = jest.spyOn(RN.Keyboard, 'addListener')
    const still = await render(<Screen title="Still">{null}</Screen>, { wrapper: withInset })
    expect(addListener).not.toHaveBeenCalled()
    await act(() => still.unmount())
    const scrolling = await render(<Screen scroll title="Scrolling">{null}</Screen>, { wrapper: withInset })
    const subscriptions = addListener.mock.results.map((r) => r.value as { remove: () => void })
    expect(subscriptions).toHaveLength(2)
    const removes = subscriptions.map((sub) => jest.spyOn(sub, 'remove'))
    await act(() => scrolling.unmount())
    for (const remove of removes) expect(remove).toHaveBeenCalled()
  })
})

describe('the sheet', () => {
  test("VoiceOver's escape gesture closes it", async () => {
    const onClose = jest.fn()
    await render(
      <BottomSheet visible title="Choose" onClose={onClose} testID="sheet">
        <RN.Text>Body</RN.Text>
      </BottomSheet>,
      { wrapper: inSafeArea },
    )
    await waitFor(() => expect(screen.getByTestId('sheet')).toBeTruthy())
    expect(screen.getByRole('header', { name: 'Choose' })).toBeTruthy()
    await fireEvent(screen.getByTestId('sheet'), 'accessibilityEscape')
    expect(onClose).toHaveBeenCalled()
  })
})

// A row that puts a name beside controls that never shrink leaves the name a
// sliver on a phone (the bring list on Android, 2026-11-26: "Starter" wrapped a
// letter or two per line). Names get their own line; links stay short.
describe('rows keep their names readable', () => {
  const panel = async (el: ReactNode) =>
    render(
      <SafeAreaProvider initialMetrics={metrics}>
        <FeedbackProvider>{el}</FeedbackProvider>
      </SafeAreaProvider>,
    )

  test("a bring-list item's count and links sit under its name, not beside it", async () => {
    const { BringList } = require('../src/dashboard/BringList')
    const view = hostViewFixture()
    await panel(<BringList view={view} run={async () => null} reload={async () => {}} cap={{}} slug="abcdefghij" notice={null} />)
    for (const it of view.items) {
      const body = screen.getByTestId(`item-body-${it.id}`)
      expect(RN.StyleSheet.flatten(body.props.style).flexDirection ?? 'column').toBe('column')
      expect(body).toContainElement(screen.getByTestId(`item-name-${it.id}`))
      const tail = screen.getByTestId(`item-tail-${it.id}`)
      expect(body).toContainElement(tail)
      // The line under the name wraps rather than running off the card.
      expect(RN.StyleSheet.flatten(tail.props.style).flexWrap).toBe('wrap')
      // Change and Remove wrap as a pair, never one alone under a wide count.
      const links = screen.getByTestId(`item-links-${it.id}`)
      expect(tail).toContainElement(links)
      expect(links).toContainElement(screen.getByRole('button', { name: `Remove ${it.name}` }))
    }
  })

  test("a song's Remove link is one word on screen and names the song to a screen reader", async () => {
    jest.mock('expo-router', () => ({ router: { push: jest.fn() } }))
    const { Guests } = require('../src/dashboard/Guests')
    const view = hostViewFixture()
    await panel(<Guests view={view} run={async () => null} reload={async () => {}} cap={{}} slug="abcdefghij" notice={null} />)
    for (const song of view.songs) {
      const link = screen.getByRole('button', { name: `Remove ${song.title}` })
      expect(link).toHaveTextContent('Remove', { exact: true })
    }
  })

  test('a tab name stays on one line and shrinks to fit rather than breaking mid-word', async () => {
    await render(<Segmented options={['Overview', 'Bring-list'] as const} value="Overview" onChange={() => {}} />)
    const label = screen.getByText('Bring-list')
    expect(label.props.numberOfLines).toBe(1)
    expect(label.props.adjustsFontSizeToFit).toBe(true)
  })
})
