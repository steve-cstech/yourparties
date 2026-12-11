import { useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RefreshControl, Text, type ScrollViewInstance } from 'react-native'
import { whenOrTbd } from '../../../../src/lib/date-vote-text'
import { BringList } from '../../../src/dashboard/BringList'
import { Guests } from '../../../src/dashboard/Guests'
import { Settings } from '../../../src/dashboard/Settings'
import { Overview } from '../../../src/dashboard/Overview'
import { FeedbackProvider, useFeedback } from '../../../src/feedback'
import { useForegroundRefresh } from '../../../src/foreground'
import { hideRemoved, useHostView } from '../../../src/host-view'
import { colors, type } from '../../../src/theme'
import { UnknownLink } from '../../../src/UnknownLink'
import { ErrorText, Screen, Segmented } from '../../../src/ui'

const TABS = ['Overview', 'Guests', 'Bring-list', 'Settings'] as const
type Tab = (typeof TABS)[number]

// The host dashboard, at /party/[slug].
export default function Dashboard() {
  const { slug } = useLocalSearchParams<{ slug: string }>()
  const host = useHostView(slug)
  const { view, cap, error, reload, invalid } = host
  // Back from a screen pushed on top (signing in from Settings, say): reload, so the
  // account state and the capability aren't stale. The first focus is the mount,
  // which useHostView already loads.
  const focused = useRef(false)
  useFocusEffect(
    useCallback(() => {
      if (focused.current) void reload()
      focused.current = true
    }, [reload]),
  )
  // Back from the background (a guest replied while the host was elsewhere): reload,
  // quietly, since the host didn't ask for it.
  const quietReload = useCallback(() => reload({ quiet: true }), [reload])
  useForegroundRefresh(quietReload)

  if (invalid) return <UnknownLink />
  if (!view || !cap) {
    return (
      <Screen back title="Your party">
        {error ? <ErrorText>{error}</ErrorText> : <Text style={{ color: colors.muted }}>Loading…</Text>}
      </Screen>
    )
  }
  return (
    <FeedbackProvider>
      <Board slug={slug} host={host as Loaded} />
    </FeedbackProvider>
  )
}

type Loaded = ReturnType<typeof useHostView> & {
  view: NonNullable<ReturnType<typeof useHostView>['view']>
  cap: NonNullable<ReturnType<typeof useHostView>['cap']>
}

function Board({ slug, host }: { slug: string; host: Loaded }) {
  const { view: served, cap, error, notice, reload, run } = host
  const feedback = useFeedback()
  const [tab, setTab] = useState<Tab>('Overview')
  // Held here, not in Overview (which unmounts with its tab), so turning "Email
  // guests" off lasts while the host moves between tabs, as on the web.
  const [emailGuests, setEmailGuests] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const scrollRef = useRef<ScrollViewInstance>(null)

  // Rows waiting on an Undo are gone from every panel at once.
  const view = useMemo(() => hideRemoved(served, feedback.hidden), [served, feedback.hidden])

  // A successful op's message, and a reload that failed while the dashboard was
  // up, go to the feedback bar.
  useEffect(() => {
    if (notice) feedback.say(notice, Number.MAX_SAFE_INTEGER)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice])
  useEffect(() => {
    if (error) feedback.fail(error)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error])

  const goTo = (t: Tab) => {
    setTab(t)
    // A new tab starts at its top, not at the old tab's scroll offset.
    scrollRef.current?.scrollTo({ y: 0, animated: false })
  }

  const onRefresh = async () => {
    setRefreshing(true)
    await reload()
    setRefreshing(false)
  }

  const props = { view, run, reload, cap, slug, notice, goToSettings: () => goTo('Settings') }
  const when = whenOrTbd(view.whenLabel, !!view.dateVote)
  return (
    <Screen
      back
      scroll
      title={view.details.title}
      scrollRef={scrollRef}
      // The tabs stay pinned at the top once the title scrolls away.
      sticky={<Segmented options={TABS} value={tab} onChange={goTo} />}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.muted} />}
    >
      {/* "Date to be decided" while guests vote on it (an older server sends no dateVote). */}
      {when ? (
        <Text style={{ color: colors.muted, fontSize: type.body }}>
          {when}
          {view.whenLabel && view.whenRelative ? ` · ${view.whenRelative}` : ''}
        </Text>
      ) : null}
      {tab === 'Overview' ? <Overview {...props} emailGuests={emailGuests} onEmailGuestsChange={setEmailGuests} /> : null}
      {tab === 'Guests' ? <Guests {...props} /> : null}
      {tab === 'Bring-list' ? <BringList {...props} /> : null}
      {tab === 'Settings' ? <Settings {...props} /> : null}
    </Screen>
  )
}
