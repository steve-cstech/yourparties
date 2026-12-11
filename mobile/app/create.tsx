import * as Clipboard from 'expo-clipboard'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'
import type { TemplateKey } from '../../src/lib/app-api-types'
import { MAX_DATE_OPTIONS, MIN_DATE_OPTIONS } from '../../src/lib/limits'
import { TEMPLATE_LABELS, TEMPLATE_ORDER } from '../../src/lib/templates'
import { api, ApiError, SOMETHING_WRONG, type CreatePartyBody } from '../src/api'
import { withCapability } from '../src/capability'
import { SITE_URL } from '../src/config'
import { dateOptionsField, deviceTimeZone, earlyTime, isEarly, wallClock } from '../src/dates'
import { hostUrlFor, openOnWeb } from '../src/links'
import { saveHostLink } from '../src/secure'
import { useSession } from '../src/session'
import { colors, space, type } from '../src/theme'
import { Button, Card, CARD_PADDING, Chip, confirmEarlyTime, ErrorText, Field, mutedText, Screen, TextLink, Toggle, useFlash } from '../src/ui'
import { WhenField } from '../src/WhenField'

type DateRow = { key: number; value: Date | null }

export default function Create() {
  const { from } = useLocalSearchParams<{ from?: string }>()
  const { refresh } = useSession()
  const [templateKey, setTemplateKey] = useState<TemplateKey>('bbq')
  const [title, setTitle] = useState('')
  const [where, setWhere] = useState('')
  const [headcount, setHeadcount] = useState('')
  const [vibe, setVibe] = useState('')
  const [when, setWhen] = useState<Date | null>(null)
  // "Not sure when? Let guests vote": the one When field becomes two to six date
  // rows, sent as one comma-joined `date_options` field (app bodies are strings).
  const [voting, setVoting] = useState(false)
  const nextKey = useRef(MIN_DATE_OPTIONS)
  const [dates, setDates] = useState<DateRow[]>(() => Array.from({ length: MIN_DATE_OPTIONS }, (_, key) => ({ key, value: null })))
  const setDate = (key: number, value: Date | null) => setDates((cur) => cur.map((r) => (r.key === key ? { ...r, value } : r)))
  const addDate = () =>
    setDates((cur) => (cur.length >= MAX_DATE_OPTIONS ? cur : [...cur, { key: nextKey.current++, value: null }]))
  const removeDate = (key: number) =>
    setDates((cur) => (cur.length <= MIN_DATE_OPTIONS ? cur : cur.filter((r) => r.key !== key)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [needsWeb, setNeedsWeb] = useState(false)
  // Set when the party was made but this phone couldn't keep its host link: the link
  // to copy. Create stays disabled then, so a second tap can't make a second party.
  const [unsavedLink, setUnsavedLink] = useState<{ slug: string; hostToken: string } | null>(null)
  const [copied, flash] = useFlash<true>()
  // With `from`, submitting waits for the origin's view: without its template the
  // server wouldn't copy the list, and nothing would say so.
  const [origin, setOrigin] = useState<'loading' | 'ready' | 'failed'>(from ? 'loading' : 'ready')
  const [attempt, setAttempt] = useState(0)

  // "Host this again": prefill from the origin and preselect its template,
  // so the server copies its list (it does so only when the template matches).
  useEffect(() => {
    if (!from) return
    let live = true
    setOrigin('loading')
    setError(null)
    withCapability(from, (cap) => api.hostView(from, cap)).then(
      (view) => {
        if (!live) return
        // Only fields the host hasn't started typing in.
        setTitle((t) => t || view.details.title)
        setWhere((w) => w || (view.details.location_text ?? ''))
        if (view.templateKey) setTemplateKey(view.templateKey)
        setOrigin('ready')
      },
      () => {
        if (!live) return
        setOrigin('failed')
        setError("Couldn't load that party.")
      },
    )
    return () => {
      live = false
    }
  }, [from, attempt])

  async function submit() {
    setError(null)
    setNeedsWeb(false)
    if (origin !== 'ready' || unsavedLink) return
    if (!title.trim()) return setError('Give your party a title.')
    const body: CreatePartyBody = { title: title.trim(), template_key: templateKey }
    if (voting) {
      const field = dateOptionsField(dates.map((r) => r.value))
      if (!field.ok) return setError(field.error)
      body.date_options = field.value
    } else if (when) body.starts_at = wallClock(when)
    // The picked wall-clock is on the phone's clock; the server reads it in this zone. Sent
    // always (as the web form does), so a dateless party still starts in the phone's zone.
    const zone = deviceTimeZone()
    if (zone) body.time_zone = zone
    if (where.trim()) body.location_text = where.trim()
    if (headcount.trim()) body.headcount_est = headcount.trim()
    if (vibe.trim()) body.vibe = vibe.trim()
    if (from) body.from = from
    // A time before 07:00 is usually a slip on the clock: ask before sending.
    const early = voting ? earlyTime(dates.map((r) => r.value)) : when && isEarly(when) ? when : null
    if (early && !(await confirmEarlyTime(early))) return
    setBusy(true)
    try {
      // The origin's held link proves "yours" for a link-only party, so a remix sends
      // it: an expired bearer next to that link retries with the link alone instead
      // of failing the remix. A new party (no `from`) sends the session alone.
      let signedIn = false
      const created = await withCapability(from, (c) => {
        signedIn = !!c.session
        return api.createParty(body, c)
      })
      // A signed-in create makes the account the owner: refresh, so My parties, the
      // account screen and account deletion see the new party.
      if (signedIn) void refresh()
      // Secure storage can fail. Try once more; if it still does, the host link exists
      // nowhere but here, so show it to copy instead of a generic error.
      const link = { slug: created.slug, hostToken: created.hostToken }
      try {
        await saveHostLink(link).catch(() => saveHostLink(link))
      } catch {
        setUnsavedLink(link)
        return
      }
      router.replace({ pathname: '/party/[slug]/created', params: { slug: created.slug } })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'captcha_required') setNeedsWeb(true)
      if (err instanceof ApiError && err.code === 'invalid_request') {
        setError(err.issues?.[0]?.message ?? err.message)
      } else setError(err instanceof ApiError ? err.message : SOMETHING_WRONG)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen title="Create a party" back scroll>
      <Card title="Occasion">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {TEMPLATE_ORDER.map((key) => (
            <Chip
              key={key}
              label={TEMPLATE_LABELS[key]}
              selected={key === templateKey}
              onPress={() => setTemplateKey(key)}
            />
          ))}
        </View>
      </Card>
      <Field label="Title" value={title} onChangeText={setTitle} maxLength={120} />
      {voting ? (
        <Card title="Dates to vote on">
          <Text style={mutedText}>Offer two to six. Guests tick every date that works, then you pick one.</Text>
          {dates.map((r, i) => (
            <View key={r.key} style={{ gap: space.xs }}>
              <WhenField label={`Date ${i + 1}`} value={r.value} onChange={(d) => setDate(r.key, d)} bleed={CARD_PADDING} />
              {dates.length > MIN_DATE_OPTIONS ? (
                <TextLink label="Remove" accessibilityLabel={`Remove date ${i + 1}`} onPress={() => removeDate(r.key)} />
              ) : null}
            </View>
          ))}
          {dates.length < MAX_DATE_OPTIONS ? <TextLink label="+ Add another date" size="body" onPress={addDate} /> : null}
        </Card>
      ) : (
        <WhenField label="When" value={when} onChange={setWhen} />
      )}
      <Toggle
        label="Not sure when? Let guests vote"
        value={voting}
        onValueChange={(v) => {
          setVoting(v)
          setError(null)
        }}
      />
      <Field label="Where" value={where} onChangeText={setWhere} />
      <Field label="Rough headcount" value={headcount} onChangeText={setHeadcount} keyboardType="number-pad" />
      <Field label="Vibe" value={vibe} onChangeText={setVibe} />
      {error ? <ErrorText>{error}</ErrorText> : null}
      {unsavedLink ? (
        <>
          <ErrorText>
            Your party is made, but this phone couldn't keep its host link. Copy it now and keep it somewhere safe.
          </ErrorText>
          <Button
            title={copied ? 'Copied!' : 'Copy host link'}
            onPress={() =>
              Clipboard.setStringAsync(hostUrlFor(unsavedLink.slug, unsavedLink.hostToken)).then(() => flash(true), () => {})
            }
          />
        </>
      ) : null}
      {needsWeb ? <Button title="Finish on the web" variant="secondary" onPress={() => openOnWeb(`${SITE_URL}/create`)} /> : null}
      {origin === 'failed' ? <Button title="Try again" variant="secondary" onPress={() => setAttempt((n) => n + 1)} /> : null}
      <Button title="Create party" onPress={submit} busy={busy} disabled={origin !== 'ready' || !!unsavedLink} />
      <Text style={{ color: colors.muted, fontSize: type.small }}>
        By creating a party you agree to our{' '}
        <Text
          accessibilityRole="link"
          accessibilityLabel="Terms"
          style={{ color: colors.ink, textDecorationLine: 'underline' }}
          onPress={() => void openOnWeb(`${SITE_URL}/terms`)}
        >
          Terms
        </Text>
        .
      </Text>
    </Screen>
  )
}
