import { Link, router, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, View } from 'react-native'
import { whenOrTbd } from '../../src/lib/date-vote-text'
import { api, ApiError } from '../src/api'
import { ukWhen } from '../src/dates'
import { SITE_URL } from '../src/config'
import { openOnWeb } from '../src/links'
import { withCapability } from '../src/capability'
import { useForegroundRefresh } from '../src/foreground'
import { mergeParties, type PartyListRow } from '../src/parties'
import { getHostLinks, onHostLinksChanged, removeHostLink, type HeldHostLink } from '../src/secure'
import { useSession } from '../src/session'
import { colors, radius, space, type } from '../src/theme'
import { Tappable } from '../src/tappable'
import { Button, Empty, Screen, TextLink } from '../src/ui'

const UNKNOWN_PARTIES = "Couldn't load your account's parties. Pull down to try again."

function whenOf(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : ukWhen(d)
}

// `reload` goes up each time the screen re-reads everything (a pull, or coming back to
// the app), so a held party that couldn't be read is tried again, not left saying
// "Can't load this party" until the app is reopened.
function Row({ row, reload }: { row: PartyListRow; reload: number }) {
  const [loaded, setLoaded] = useState<{ title: string; when: string | null } | 'failed' | null>(null)
  // The server says the link no longer opens this party (deleted, taken down, or a
  // wrong token): offer to forget it, rather than listing it forever.
  const [dead, setDead] = useState(false)
  const heldOnly = row.source === 'link'

  useEffect(() => {
    if (!heldOnly) return
    let live = true
    withCapability(row.slug, (cap) => api.hostView(row.slug, cap)).then(
      (v) => {
        if (!live) return
        setLoaded({ title: v.details.title, when: whenOrTbd(v.whenLabel, !!v.dateVote) })
        setDead(false)
      },
      (err) => {
        if (!live) return
        // A re-read that fails keeps what an earlier read showed.
        setLoaded((prev) => (prev && prev !== 'failed' ? prev : 'failed'))
        // Only the server saying the link no longer opens the party marks it dead; a
        // hiccup says nothing new, so a row already known to be dead stays so.
        if (err instanceof ApiError && (err.status === 403 || err.status === 404)) setDead(true)
      },
    )
    return () => {
      live = false
    }
  }, [heldOnly, row.slug, reload])

  const title = row.title ?? (loaded && loaded !== 'failed' ? loaded.title : null)
  // An owned row comes from /me, which carries no vote state, so an undated owned
  // party shows no date there (as on the web's My parties); a held one's host view
  // says "Date to be decided" while guests vote.
  const when = heldOnly ? (loaded && loaded !== 'failed' ? loaded.when : null) : whenOf(row.startsAt)
  function confirmRemove() {
    Alert.alert(
      'Remove from this phone?',
      'This only forgets the host link on this phone. The party itself is not changed.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => void removeHostLink(row.slug).catch(() => {}) },
      ],
    )
  }

  const link = (
    <Link href={{ pathname: '/party/[slug]', params: { slug: row.slug } }} asChild>
      <Tappable feedback="tint" accessibilityRole="link" accessibilityLabel={title ?? 'Untitled party'} style={s.row}>
        <Text style={s.rowTitle}>{title ?? 'Untitled party'}</Text>
        {loaded === 'failed' ? (
          <Text style={s.rowMeta}>Can't load this party</Text>
        ) : heldOnly && !loaded ? (
          <ActivityIndicator color={colors.muted} />
        ) : when ? (
          <Text style={s.rowMeta}>{when}</Text>
        ) : null}
      </Tappable>
    </Link>
  )
  if (!dead) return link
  return (
    <View style={{ gap: space.xs }}>
      {link}
      <TextLink label="Remove from this phone" size="body" onPress={confirmRemove} />
    </View>
  )
}

export default function MyParties() {
  const { state, refresh } = useSession()
  const [held, setHeld] = useState<HeldHostLink[]>([])
  const [refreshing, setRefreshing] = useState(false)
  // Host links are captured while another screen is on top, so re-read on focus.
  // Reads can overlap (focus, a save behind this screen, a pull), so only the newest
  // one's answer is kept; a failed read keeps the list as it was.
  const latestRead = useRef(0)
  const readHeld = useCallback(async () => {
    const n = ++latestRead.current
    try {
      const links = await getHostLinks()
      if (n === latestRead.current) setHeld(links)
    } catch {
      // keep what is shown
    }
  }, [])
  const reread = useCallback(() => {
    void readHeld()
  }, [readHeld])
  useFocusEffect(reread)
  // And when a link is saved or removed while this screen is unseen underneath
  // (a host link opened with the app closed), so going back never shows it empty.
  useEffect(() => onHostLinksChanged(reread), [reread])
  // The account's parties and the links on this phone, read again: by a pull, or by
  // coming back to the app from the background.
  const [reloads, setReloads] = useState(0)
  const rereadAll = useCallback(() => {
    setReloads((n) => n + 1)
    return Promise.all([refresh(), readHeld()])
  }, [refresh, readHeld])
  useForegroundRefresh(rereadAll)
  // null: signed in, but /me couldn't be reached, so the account's parties are unknown.
  const unknown = state.status === 'signedIn' && state.parties === null
  const owned = (state.status === 'signedIn' ? state.parties : null) ?? []
  const rows = useMemo(() => mergeParties(owned, held), [owned, held])

  return (
    <Screen title="YourParties">
      <Button title="Create a party" onPress={() => router.push('/create')} />
      {state.status === 'loading' ? (
        <ActivityIndicator color={colors.muted} />
      ) : (
        <FlatList
          testID="parties-list"
          data={rows}
          keyExtractor={(r) => r.slug}
          extraData={reloads}
          renderItem={({ item }) => <Row row={item} reload={reloads} />}
          contentContainerStyle={{ gap: space.md }}
          ListHeaderComponent={unknown ? <Empty>{UNKNOWN_PARTIES}</Empty> : undefined}
          ListEmptyComponent={unknown ? undefined : <Empty>No parties yet. Create one, or open a host link on this phone.</Empty>}
          // Pull down to re-read the account's parties and the links on this phone.
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true)
            try {
              await rereadAll()
            } finally {
              setRefreshing(false)
            }
          }}
        />
      )}
      <View style={s.footer}>
        {state.status === 'signedIn' ? (
          <TextLink label="Account" role="link" size="body" onPress={() => router.push('/account')} />
        ) : state.status === 'signedOut' ? (
          <TextLink label="Sign in" role="link" size="body" onPress={() => router.push('/signin')} />
        ) : null}
        <TextLink label="Privacy" role="link" size="body" onPress={() => void openOnWeb(`${SITE_URL}/privacy`)} />
        <TextLink label="Terms" role="link" size="body" onPress={() => void openOnWeb(`${SITE_URL}/terms`)} />
      </View>
    </Screen>
  )
}

const s = StyleSheet.create({
  row: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space.lg,
    gap: space.xs,
  },
  rowTitle: { fontSize: type.heading, fontWeight: '700', color: colors.ink },
  rowMeta: { fontSize: type.small, color: colors.muted },
  footer: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: space.md, padding: space.sm },
})
