import * as Clipboard from 'expo-clipboard'
import { router, useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { Text, View } from 'react-native'
import QRCode from 'react-native-qrcode-svg'
import { whenOrTbd } from '../../../../src/lib/date-vote-text'
import { useHostView } from '../../../src/host-view'
import { guestPreviewUrlFor, hostUrlFor, NO_BROWSER, openOnWeb } from '../../../src/links'
import { shareInvite } from '../../../src/share'
import { colors, type } from '../../../src/theme'
import { UnknownLink } from '../../../src/UnknownLink'
import { bodyText, Button, Card, ErrorText, mutedText, Screen, useFlash } from '../../../src/ui'

// "Your party is ready": the guest link to send round, and the private host link.
export default function Created() {
  const { slug } = useLocalSearchParams<{ slug: string }>()
  const { view, cap, error, invalid } = useHostView(slug)
  const [shareError, setShareError] = useState<string | null>(null)
  const [copied, flash] = useFlash<'guest' | 'host'>()
  const [showQr, setShowQr] = useState(false)
  const qrLogged = useRef(false)

  if (invalid) return <UnknownLink />
  if (!view || !cap) {
    return (
      <Screen title="Your party is ready">
        {error ? <ErrorText>{error}</ErrorText> : <Text style={{ color: colors.muted }}>Loading…</Text>}
      </Screen>
    )
  }

  const { guestUrl } = view
  // "Date to be decided" while guests vote on it.
  const when = whenOrTbd(view.whenLabel, !!view.dateVote)
  const hostUrl = cap.hostToken ? hostUrlFor(slug, cap.hostToken) : null
  // Only with the host link: the preview drops the host cookie in the browser it
  // opens first, so this look isn't counted as a guest's. A session alone can't.
  // (On iOS that browser is the in-app Safari view, whose cookies Safari doesn't share.)
  const previewUrl = cap.hostToken ? guestPreviewUrlFor(slug, cap.hostToken) : null
  const share = (kind: 'copy' | 'whatsapp' | 'share_sheet') => {
    setShareError(null)
    return shareInvite(kind, slug, guestUrl).then(
      () => kind === 'copy' && flash('guest'),
      () => setShareError('Could not share. Try again.'),
    )
  }

  function toggleQr() {
    setShowQr((v) => !v)
    if (!qrLogged.current) {
      qrLogged.current = true
      void shareInvite('qr', slug, guestUrl)
    }
  }

  return (
    <Screen title="Your party is ready" scroll>
      <Card title={view.details.title}>
        {when ? <Text style={mutedText}>{when}</Text> : null}
        <Text selectable style={bodyText}>
          {guestUrl}
        </Text>
        <Text style={mutedText}>Guests open it in their browser. No app to download, no account.</Text>
        {previewUrl ? (
          <Button
            title="See what guests see"
            variant="secondary"
            onPress={() => {
              setShareError(null)
              void openOnWeb(previewUrl).then(
                (opened) => opened || setShareError(NO_BROWSER),
                () => setShareError(NO_BROWSER),
              )
            }}
          />
        ) : null}
        <Button title={copied === 'guest' ? 'Copied!' : 'Copy guest link'} onPress={() => share('copy')} />
        <Button title="WhatsApp" variant="secondary" onPress={() => share('whatsapp')} />
        <Button title="Share…" variant="secondary" onPress={() => share('share_sheet')} />
        <Button title={showQr ? 'Hide QR' : 'Show QR'} variant="secondary" onPress={toggleQr} />
        {showQr ? (
          <View style={{ alignItems: 'center', gap: 12 }}>
            <Text style={{ color: colors.ink, fontSize: type.heading, fontWeight: '700' }}>{view.details.title}</Text>
            {/* Never the host URL: this is meant to be shown to guests. */}
            <QRCode value={guestUrl} size={220} />
          </View>
        ) : null}
      </Card>
      {hostUrl ? (
        <Card title="Host link">
          <Text style={mutedText}>
            Private: this link controls the party. Don't post it where guests can see.
          </Text>
          <Button
            title={copied === 'host' ? 'Copied!' : 'Copy host link'}
            variant="secondary"
            onPress={() => Clipboard.setStringAsync(hostUrl).then(() => flash('host'))}
          />
        </Card>
      ) : null}
      {shareError ? <ErrorText>{shareError}</ErrorText> : null}
      <Button
        title="Open the dashboard"
        onPress={() => router.replace({ pathname: '/party/[slug]', params: { slug } })}
      />
    </Screen>
  )
}
