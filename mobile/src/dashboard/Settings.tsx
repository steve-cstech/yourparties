import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { Alert, Image, Text, View } from 'react-native'
import { api, ApiError, describeError, SOMETHING_WRONG, type HostFields, type HostOpPath } from '../api'
import { SITE_URL } from '../config'
import { withCapability } from '../capability'
import { pickAndShrinkCover } from '../cover'
import { deviceTimeZone, isEarly, parseWallClock, wallClock } from '../dates'
import { useGuard, useOptimistic, type PanelProps } from '../host-view'
import { useFeedback } from '../feedback'
import { haptic } from '../haptics'
import { hostUrlFor, NO_BROWSER, openOnWeb } from '../links'
import { removeHostLink } from '../secure'
import { WhenField } from '../WhenField'
import { TimeZoneSheet } from '../TimeZoneSheet'
import { zoneCity } from '../../../src/lib/time-zones'
import { useSession } from '../session'
import { colors, radius, space } from '../theme'
import { Tappable } from '../tappable'
import { bodyText, Button, Card, CARD_PADDING, confirmEarlyTime, ErrorText, Field, goHome, mutedText, TextLink, Toggle } from '../ui'

type CardKey = 'details' | 'payment' | 'privacy' | 'cover' | 'account' | 'delete'
const SAVED = 'Saved ✓'

export function Settings({ view, run, reload, cap, slug }: PanelProps) {
  const { refresh } = useSession()
  const d = view.details
  const [title, setTitle] = useState(d.title)
  const [hostName, setHostName] = useState(d.host_name ?? '')
  const [when, setWhen] = useState<Date | null>(parseWallClock(view.startsAtInput))
  // Whether the host changed the date here (clearing included). Until then an empty
  // field may be a date the phone can't show (a clock change's missing hour in the
  // phone's zone), so the save sends back the server's own value, never a blank.
  const [dateTouched, setDateTouched] = useState(false)
  const changeWhen = (d: Date | null) => {
    setDateTouched(true)
    setWhen(d)
  }
  // The party's time zone. Older servers send none: the row hides, and nothing is posted.
  const serverZone = view.timeZone ?? null
  const [zone, setZone] = useState(serverZone)
  const [zoneSheet, setZoneSheet] = useState(false)
  const [syncedZone, setSyncedZone] = useState(serverZone)
  if (syncedZone !== serverZone) {
    // A save landed (or the party changed under us): follow the server's zone.
    setSyncedZone(serverZone)
    setZone(serverZone)
  }
  const zoneChanged = zone !== null && serverZone !== null && zone !== serverZone
  const zoneLabel = zone === serverZone ? view.timeZoneLabel : zone === 'Europe/London' ? 'UK time' : `${zoneCity(zone ?? '')} time`
  const [where, setWhere] = useState(d.location_text ?? '')
  const [headcount, setHeadcount] = useState(d.headcount_est == null ? '' : String(d.headcount_est))
  const [vibe, setVibe] = useState(d.vibe ?? '')
  const [paymentUrl, setPaymentUrl] = useState(d.payment_url ?? '')
  const [cost, setCost] = useState(
    d.cost_total_pence == null ? '' : (d.cost_total_pence / 100).toFixed(d.cost_total_pence % 100 ? 2 : 0),
  )
  // One message per card, so a failure sits next to what failed.
  const [msg, setMsgs] = useState<Partial<Record<CardKey, { text: string; ok: boolean }>>>({})
  // Each card is busy on its own; deleting the party locks them all.
  const { isBusy: inFlight, guard } = useGuard<CardKey>()
  const isBusy = (card: CardKey) => inFlight(card) || inFlight('delete')
  const feedback = useFeedback()
  const setMsg = (card: CardKey, text: string | null, ok = false) =>
    setMsgs((m) => ({ ...m, [card]: text ? { text, ok } : undefined }))

  // What each form held when it was last saved: "Saved ✓" shows only while the
  // form still holds it, so a change made after the save (a new time zone, say)
  // never sits under a tick that says it is saved.
  const formNow: Partial<Record<CardKey, string>> = {
    details: JSON.stringify([title, hostName, when?.getTime() ?? null, zone, where, headcount, vibe]),
    payment: JSON.stringify([paymentUrl, cost]),
  }
  const [savedForm, setSavedForm] = useState<Partial<Record<CardKey, string>>>({})

  const save = (card: CardKey, op: HostOpPath, fields: HostFields) => {
    const form = formNow[card]
    return guard(card, async () => {
      const err = await run(op, fields)
      if (!err) {
        haptic.success()
        setSavedForm((f) => ({ ...f, [card]: form }))
      }
      setMsg(card, err ?? SAVED, !err)
    })
  }

  const guarded = (card: CardKey, fn: () => Promise<void>) =>
    guard(card, async () => {
      setMsg(card, null)
      try {
        await fn()
      } catch (err) {
        setMsg(card, err instanceof ApiError ? describeError(err) : err instanceof Error ? err.message : SOMETHING_WRONG)
      }
    })

  const chooseCover = () =>
    guarded('cover', async () => {
      const file = await pickAndShrinkCover()
      if (!file) return
      await withCapability(slug, (c) => api.setCover(slug, file, c))
      await reload()
    })

  const attach = () =>
    guarded('account', async () => {
      if (!cap.session || !cap.hostToken) throw new Error('Open this party with its host link to save it.')
      await api.attach(cap.session, { slug, hostToken: cap.hostToken })
      // The account now owns this party: re-read its list so My parties, Account and
      // account deletion see it (as Create does after a signed-in create).
      void refresh()
      await reload()
    })

  function confirmDelete() {
    haptic.warning()
    Alert.alert(
      'Delete this party?',
      'Permanently removes the party page, every RSVP, claim, song and photo, and the guest link stops working. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete party permanently',
          style: 'destructive',
          onPress: () =>
            void guarded('delete', async () => {
              // Any removal still waiting on its Undo goes first.
              await feedback.flush()
              await withCapability(slug, (c) => api.deleteParty(slug, c))
              await removeHostLink(slug)
              await refresh()
              goHome()
            }),
        },
      ],
    )
  }

  const note = (card: CardKey) => {
    const m = msg[card]
    if (!m) return null
    if (m.ok && m.text === SAVED && savedForm[card] !== formNow[card]) return null
    return m.ok ? <Text style={mutedText}>{m.text}</Text> : <ErrorText>{m.text}</ErrorText>
  }

  const remind = view.remindNextYear
  const acct = view.account

  // The privacy switches move on the tap and stay live: each tap posts the
  // value it switches TO, in order (one queue per switch), so quick taps end where
  // the host left them. A failed post puts the switch back and says why.
  const [listOn, setListOn, resetListOn] = useOptimistic(d.guest_list_visible)
  const [remindOn, setRemindOn, resetRemindOn] = useOptimistic(remind?.canSet ? remind.on : false)
  // On a party picked up from another (older servers send no `continues`): may that
  // party's page link here?
  const continues = view.continues ?? null
  const [showOnPrev, setShowOnPrev, resetShowOnPrev] = useOptimistic(!!continues?.showOnPrevious)
  const queues = useRef<Record<string, { tail: Promise<void>; pending: number }>>({})
  const toggle = (op: HostOpPath, field: string, on: boolean, show: (v: boolean) => void, backToServer: () => void) => {
    show(on)
    setMsg('privacy', null)
    const q = (queues.current[op] ??= { tail: Promise.resolve(), pending: 0 })
    q.pending += 1
    q.tail = q.tail.then(async () => {
      const err = await run(op, { [field]: String(on) })
      q.pending -= 1
      if (err) setMsg('privacy', err)
      // Failed: show what the server has. Done: the last save's reload has it.
      if (err || q.pending === 0) backToServer()
    })
  }

  return (
    <View style={{ gap: space.lg }}>
      <Card title="Party details">
        <Field label="Title" value={title} onChangeText={setTitle} maxLength={120} />
        <Field label="Your name" value={hostName} onChangeText={setHostName} />
        <WhenField label="When" value={when} onChange={changeWhen} clearable bleed={CARD_PADDING} />
        {view.timeZoneLabel && zone ? (
          <Tappable
            feedback="opacity"
            accessibilityRole="button"
            accessibilityLabel={`Time zone: ${zoneLabel}. Change`}
            onPress={() => setZoneSheet(true)}
            style={{ minHeight: 44, justifyContent: 'center' }}
          >
            <Text style={mutedText}>
              Times are in {zoneLabel} · <Text style={{ color: colors.ink, textDecorationLine: 'underline' }}>Change</Text>
            </Text>
          </Tappable>
        ) : null}
        <Field label="Where" value={where} onChangeText={setWhere} />
        <Field label="Rough headcount" value={headcount} onChangeText={setHeadcount} keyboardType="number-pad" />
        <Field label="Vibe" value={vibe} onChangeText={setVibe} />
        {note('details')}
        <Button
          title="Save details"
          busy={isBusy('details')}
          disabled={!title.trim()}
          onPress={async () => {
            // Asked only for a time just picked, never for one already saved.
            if (dateTouched && when && isEarly(when) && !(await confirmEarlyTime(when))) return
            save('details', 'details', {
              title: title.trim(),
              host_name: hostName.trim(),
              starts_at: when ? wallClock(when) : dateTouched ? '' : view.startsAtInput,
              // Only once changed: the typed time stays and the real moment moves.
              ...(zoneChanged ? { time_zone: zone } : {}),
              location_text: where.trim(),
              headcount_est: headcount.trim(),
              vibe: vibe.trim(),
            })
          }}
        />
      </Card>

      {zone ? (
        <TimeZoneSheet
          visible={zoneSheet}
          value={zone}
          deviceZone={deviceTimeZone()}
          onPick={setZone}
          onClose={() => setZoneSheet(false)}
        />
      ) : null}

      <Card title="Chipping in">
        <Field label="Payment link" value={paymentUrl} onChangeText={setPaymentUrl} autoCapitalize="none" keyboardType="url" placeholder="monzo.me, paypal.me or revolut.me" />
        <Field label="Total cost (£)" value={cost} onChangeText={setCost} keyboardType="decimal-pad" />
        {view.costLabel ? <Text style={bodyText}>Total {view.costLabel}</Text> : null}
        {view.perPersonLabel ? <Text style={mutedText}>{view.perPersonLabel} each</Text> : null}
        {note('payment')}
        <Button
          title="Save chip-in"
          busy={isBusy('payment')}
          onPress={() => save('payment', 'payment', { payment_url: paymentUrl.trim(), cost_total: cost.trim() })}
        />
      </Card>

      <Card title="Privacy">
        <Toggle
          label="Show who's coming"
          value={listOn}
          disabled={inFlight('delete')}
          onValueChange={(on) => toggle('guest-list', 'guest_list_visible', on, setListOn, resetListOn)}
        />
        <Text style={mutedText}>
          {listOn
            ? 'Guests can see the list and how many each is bringing.'
            : 'Guests see the headcount only. You still see everyone.'}
        </Text>
        {remind?.canSet ? (
          <>
            <Toggle
              label="Remind me next year"
              value={remindOn}
              disabled={inFlight('delete')}
              onValueChange={(on) => toggle('remind', 'remind_next_year', on, setRemindOn, resetRemindOn)}
            />
            <Text style={mutedText}>Email me 11 months after the party so I can host it again.</Text>
          </>
        ) : null}
        {remind && !remind.canSet ? (
          <View style={{ gap: space.xs }}>
            <Text style={mutedText}>
              {remind.saved
                ? 'Sign in to the account this party is saved to, then you can ask for an email 11 months after the party to host it again.'
                : 'Sign in and save this party to your account to get a reminder next year.'}
            </Text>
            <TextLink label="Account" role="link" size="body" onPress={() => router.push('/account')} />
          </View>
        ) : null}
        {continues ? (
          <>
            <Toggle
              label="Show the last party's guests where the next one is"
              value={showOnPrev}
              disabled={inFlight('delete')}
              onValueChange={(on) =>
                toggle('show-on-previous', 'show_on_previous', on, setShowOnPrev, resetShowOnPrev)
              }
            />
            <Text style={mutedText}>
              Picked up from {continues.title}. When this is on, its page links here, so its guests can see when and
              where this party is.
            </Text>
          </>
        ) : null}
        {note('privacy')}
      </Card>

      <Card title="Cover photo">
        {d.cover_image_url ? (
          <Image
            accessibilityLabel="Current cover photo"
            source={{ uri: d.cover_image_url }}
            style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: radius.md }}
          />
        ) : (
          <View style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: radius.md, backgroundColor: colors.accentTint }} />
        )}
        {note('cover')}
        <Button title="Choose a photo" busy={isBusy('cover')} onPress={chooseCover} />
        {d.cover_image_url ? (
          <Button
            title="Remove cover"
            variant="secondary"
            busy={isBusy('cover')}
            onPress={() => save('cover', 'cover/remove', {})}
          />
        ) : null}
      </Card>

      <Card title="Invite poster">
        <Button
          title="Show QR"
          variant="secondary"
          onPress={() => router.push({ pathname: '/party/[slug]/created', params: { slug } })}
        />
      </Card>

      <Card title="On the web">
        <Text style={mutedText}>The web dashboard also exports the playlist to Spotify.</Text>
        <Button
          title="Open on the web"
          variant="secondary"
          // The host link when this phone holds one; otherwise the signed-in owner's
          // dashboard, which needs no link in its URL.
          onPress={() =>
            // Send any removal still waiting on its Undo before leaving the app.
            void feedback
              .flush()
              .then(() => openOnWeb(cap.hostToken ? hostUrlFor(slug, cap.hostToken) : `${SITE_URL}/p/${slug}/host`))
              .then(
                (opened) => opened || feedback.fail(NO_BROWSER),
                () => feedback.fail(NO_BROWSER),
              )
          }
        />
      </Card>

      <Card title="Saved to your account">
        {acct.kind === 'anon' ? (
          <TextLink
            label="Sign in to keep this party findable"
            role="link"
            size="body"
            onPress={() => router.push('/signin')}
          />
        ) : null}
        {acct.kind === 'signed-in' ? <Button title="Save to my account" busy={isBusy('account')} onPress={attach} /> : null}
        {acct.kind === 'owned' ? <Text style={bodyText}>{acct.email ? `Saved to ${acct.email}` : 'Saved to your account'}</Text> : null}
        {acct.kind === 'owned-by-other' ? <Text style={bodyText}>Saved to another account</Text> : null}
        {acct.kind === 'saved-signed-out' ? (
          <Text style={bodyText}>Saved to an account. If it's yours, sign in to see it.</Text>
        ) : null}
        {note('account')}
      </Card>

      <Card title="Delete this party">
        <Text style={mutedText}>
          Permanently removes the party page, every RSVP, claim, song and photo, and the guest link stops working. This
          cannot be undone.
        </Text>
        {note('delete')}
        <Button title="Delete this party" variant="danger" busy={isBusy('delete')} onPress={confirmDelete} />
      </Card>
    </View>
  )
}
