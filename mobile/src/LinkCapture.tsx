import { router, type Href } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { ApiError, SOMETHING_WRONG } from './api'
import { colors } from './theme'
import { Button, goHome } from './ui'

export const NOT_A_LINK = 'Not a party link'

export type LinkResolution = { to: Href } | { error: string }

// The screen behind an opened host link: a spinner while `resolve` checks the link
// with the server and keeps it, then a replace to where it leads, or the error with
// a way back. A thrown 401/403 (the server refused the link) shows `refused`.
//
// Keyed on the link, so a newer link on a mounted screen re-runs and StrictMode's
// double effect can't save twice.
export function LinkCapture({
  linkKey,
  resolve,
  refused,
}: {
  linkKey: string
  resolve: () => Promise<LinkResolution>
  refused: string
}) {
  const [error, setError] = useState<string | null>(null)
  const started = useRef<string | null>(null)
  const latest = useRef(resolve)
  latest.current = resolve

  useEffect(() => {
    if (started.current === linkKey) return
    started.current = linkKey
    setError(null)
    latest.current().then(
      (r) => ('error' in r ? setError(r.error) : router.replace(r.to)),
      (err) =>
        setError(err instanceof ApiError && (err.status === 401 || err.status === 403) ? refused : SOMETHING_WRONG),
    )
  }, [linkKey, refused])

  return (
    <View style={styles.root}>
      {error ? (
        <>
          <Text style={styles.title} accessibilityRole="header">
            {error}
          </Text>
          <Button title="Back" onPress={goHome} />
        </>
      ) : (
        <ActivityIndicator color={colors.muted} />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16, backgroundColor: colors.bg },
  title: { fontSize: 24, fontWeight: '700', color: colors.ink, textAlign: 'center' },
})
