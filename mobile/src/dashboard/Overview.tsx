import { router } from 'expo-router'
import { useState } from 'react'
import { Keyboard, Text, useWindowDimensions, View } from 'react-native'
import { ANNOUNCEMENT_MAX_CHARS } from '../../../src/lib/limits'
import { itsOnMessage, votesLabel } from '../../../src/lib/date-vote-text'
import type { ShareChannel } from '../api'
import { SITE_URL } from '../config'
import { isEarly, wallClock } from '../dates'
import { ItemIcon } from '../icons'
import { openOnWeb } from '../links'
import { nextPartyHeading, passOnMessage, shareInvite } from '../share'
import { colors, space, type } from '../theme'
import {
  bodyText,
  Button,
  Card,
  CARD_PADDING,
  confirmDestructive,
  confirmEarlyTime,
  Empty,
  Field,
  mutedText,
  TextLink,
  Toggle,
  useFlash,
} from '../ui'
import { WhenField } from '../WhenField'
import { useOps, useOptimistic, type PanelProps } from '../host-view'
import { useSession } from '../session'
import { REMOVE_GUEST_MESSAGE, removeGuestTitle } from './Guests'
import { LARGE_TEXT } from './layout'

function Tile({ label, value, large }: { label: string; value: number; large: boolean }) {
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      // Two by two at large text sizes: four in a row would clip.
      style={{ width: large ? '50%' : '25%', alignItems: 'center', gap: 2, paddingVertical: large ? space.sm : 0 }}
    >
      <Text style={{ fontSize: type.title, fontWeight: '700', color: colors.ink }}>{value}</Text>
      <Text style={[mutedText, { textAlign: 'center' }]}>{label}</Text>
    </View>
  )
}

// Busy keys: 'post', 'enough' for the enough card's two answers (one locks the
// other), 'dates' for the Find the date card (picking, removing, adding and
// reopening all change the one vote), and 'passOn' for the Pass it on card (switching it and removing the next
// party's link both write this party's pass-on state). Deleting an update waits for
// its Undo.
// `emailGuests` is owned by the dashboard so the choice survives a tab switch.
export function Overview({
  view,
  run,
  slug,
  goToSettings,
  emailGuests: email,
  onEmailGuestsChange: setEmail,
}: PanelProps & { emailGuests: boolean; onEmailGuestsChange: (on: boolean) => void }) {
  const { state: session } = useSession()
  const [text, setText] = useState('')
  const [copied, flashCopied] = useFlash<true>()
  const { isBusy, op, removal, feedback } = useOps(run)
  const large = useWindowDimensions().fontScale >= LARGE_TEXT

  const going = view.rsvps.filter((r) => r.status === 'yes').reduce((n, r) => n + r.party_size, 0)
  const maybe = view.rsvps.filter((r) => r.status === 'maybe').length
  const needed = view.items.filter((i) => i.remaining > 0)
  // Which answer the enough card is sending, for its spinner.
  const [answering, setAnswering] = useState<'update' | 'keep' | null>(null)
  const enough = view.enough && view.enough.changes.length > 0 ? view.enough : null

  // "Have we got enough?" (the web's answerEnough). Removals still waiting on their
  // Undo are sent first, so an item just removed is gone before the server works the
  // list out again; it applies only what is true then. "Keep as is" names the items
  // the card proposed, so their rule is cleared and the card leaves.
  async function answerEnough(keep: boolean) {
    if (!enough || isBusy('enough')) return
    setAnswering(keep ? 'keep' : 'update')
    await op(
      'enough',
      keep ? 'items/keep' : 'items/enough',
      keep ? { item_ids: enough.changes.map((c) => c.itemId).join(',') } : {},
      keep ? 'Kept as it is ✓' : 'List updated ✓',
      feedback.flush,
    )
    setAnswering(null)
  }

  // Guarded: a double tap with "Email guests" on would post twice and spend two
  // of the party's daily email blasts. Once it's posted the keyboard goes, as the
  // multi-line box can't be left by a return key; a failed post keeps it up to fix.
  async function post() {
    const body = { body: text.trim(), email_guests: email ? 'on' : undefined }
    if ((await op('post', 'announcements', body, 'Update posted ✓')) === null) {
      setText('')
      Keyboard.dismiss()
    }
  }

  // "Your turn next" (all optional: an older server sends none of it). Passing it on
  // moves at once, like the Settings switches, and goes back if the server refuses.
  const passOn = view.passOn
  const nextParty = view.nextParty ?? null
  const [passedOn, setPassedOn, resetPassedOn] = useOptimistic(!!passOn?.on)
  const [messageCopied, flashMessageCopied] = useFlash<true>()
  const message = passOnMessage({ title: view.details.title, hostName: view.details.host_name ?? null, url: view.guestUrl })

  async function togglePassOn(next: boolean) {
    if (isBusy('passOn')) return
    setPassedOn(next)
    const result = await op(
      'passOn',
      'pass-on',
      { pass_on: String(next) },
      next ? 'Passed on ✓ Now share the message with the group.' : 'Stopped passing it on ✓',
    )
    // Done: the reload has the server's value. Failed: the server's value shows again.
    // Turned away (a second tap in the same frame, before isBusy could show it): the
    // first tap's write is still saving, and it resets when it lands.
    if (result !== undefined) resetPassedOn()
  }

  function sharePassOn(kind: Exclude<ShareChannel, 'qr'>) {
    shareInvite(kind, slug, view.guestUrl, { message, surface: 'pass_on' }).then(
      () => {
        if (kind === 'copy') flashMessageCopied(true)
      },
      () => feedback.fail(kind === 'copy' ? 'Could not copy. Try again.' : 'Could not share. Try again.'),
    )
  }

  // For good, and it switches passing it on off too, so it asks first. The server's
  // notice (which says so) shows in the bar.
  function removeNextLink() {
    if (!nextParty || isBusy('passOn')) return
    confirmDestructive(
      'Remove the link for good?',
      `Your party’s page will stop linking to ${nextParty.title}. Passing it on will switch off too.`,
      'Remove link',
      () => void op('passOn', 'next-party/hide', { next_slug: nextParty.slug }),
    )
  }

  // "Find the date" (optional: an older server sends none). The web's card, word for
  // word: picking doesn't ask first (the host can reopen the vote), removing a date
  // does (its votes go with it), and the last date can't be removed (the host sets
  // the date in Settings instead).
  const dateVote = view.dateVote ?? null
  const [newDate, setNewDate] = useState<Date | null>(null)
  const [itsOnCopied, flashItsOnCopied] = useFlash<true>()
  const itsOn = view.whenLabel ? itsOnMessage({ title: view.details.title, whenLabel: view.whenLabel, url: view.guestUrl }) : null

  function pickDate(optionId: string) {
    if (isBusy('dates')) return
    void op('dates', 'dates/pick', { option_id: optionId }, 'Date set ✓ Now tell the group.')
  }

  function removeDate(optionId: string, label: string, votes: number) {
    if (isBusy('dates')) return
    const lost = votes === 0 ? '' : votes === 1 ? ' Its 1 vote will be lost.' : ` Its ${votes} votes will be lost.`
    confirmDestructive('Remove this date?', `Remove ${label} from the dates to vote on?${lost}`, 'Remove', () =>
      void op('dates', 'dates/remove', { option_id: optionId }, 'Date removed ✓'),
    )
  }

  // One row per person, even when they ticked several dates: the server purges every
  // vote that guest holds from any one of their vote ids (the web's removeGuest).
  const voters = (() => {
    const seen = new Map<string, { name: string; voteId: string }>()
    for (const o of dateVote?.options ?? []) {
      for (const v of o.voters) if (!seen.has(v.guestKey)) seen.set(v.guestKey, { name: v.name, voteId: v.voteId })
    }
    return [...seen.entries()].map(([key, v]) => ({ key, ...v }))
  })()

  function removeVoter(name: string, voteId: string) {
    if (isBusy('dates')) return
    confirmDestructive(removeGuestTitle(name), REMOVE_GUEST_MESSAGE, 'Remove', () =>
      void op('dates', 'guests/remove', { vote_id: voteId }, 'Removed from the party ✓'),
    )
  }

  async function addDate() {
    if (isBusy('dates')) return
    if (!newDate) return feedback.fail('Choose a date and time to offer.')
    if (isEarly(newDate) && !(await confirmEarlyTime(newDate))) return
    if ((await op('dates', 'dates', { starts_at: wallClock(newDate) }, 'Date added ✓')) === null) setNewDate(null)
  }

  function reopenVote() {
    if (isBusy('dates')) return
    void op('dates', 'dates/reopen', {}, 'Vote reopened ✓ Guests can tick dates again.')
  }

  // The "It's on!" message, logged as an ordinary share (the web's ShareButtons).
  function shareItsOn(kind: Exclude<ShareChannel, 'qr'>) {
    if (!itsOn) return
    shareInvite(kind, slug, view.guestUrl, { message: itsOn }).then(
      () => {
        if (kind === 'copy') flashItsOnCopied(true)
      },
      () => feedback.fail(kind === 'copy' ? 'Could not copy. Try again.' : 'Could not share. Try again.'),
    )
  }

  function copy() {
    shareInvite('copy', slug, view.guestUrl).then(
      () => flashCopied(true),
      () => feedback.fail('Could not copy. Try again.'),
    )
  }

  return (
    <View style={{ gap: space.lg }}>
      {dateVote && !view.isOver ? (
        <Card title={dateVote.state === 'picked' ? 'It’s on!' : 'Find the date'}>
          {dateVote.state === 'picked' ? (
            <>
              <Text style={mutedText}>
                {view.whenLabel ? `${view.details.title} is on ${view.whenLabel}. ` : ''}Send this to the group so they
                can reply.
              </Text>
              {itsOn ? (
                <>
                  <Text style={bodyText}>{itsOn}</Text>
                  <View style={{ flexDirection: large ? 'column' : 'row', gap: space.sm }}>
                    <View style={large ? undefined : { flex: 1 }}>
                      <Button title="WhatsApp" onPress={() => shareItsOn('whatsapp')} />
                    </View>
                    <View style={large ? undefined : { flex: 1 }}>
                      <Button title="Share…" variant="secondary" onPress={() => shareItsOn('share_sheet')} />
                    </View>
                  </View>
                  <Button
                    title={itsOnCopied ? 'Copied!' : 'Copy message'}
                    variant="secondary"
                    onPress={() => shareItsOn('copy')}
                  />
                </>
              ) : null}
              {dateVote.canReopen ? (
                <TextLink label="Reopen the vote" disabled={isBusy('dates')} onPress={reopenVote} />
              ) : null}
            </>
          ) : (
            <>
              <Text style={mutedText}>
                {dateVote.state === 'open'
                  ? `${dateVote.voterCount} ${dateVote.voterCount === 1 ? 'guest has' : 'guests have'} voted. Pick a date when you’re ready: guests can reply once it’s set.`
                  : 'Every date offered has passed. Offer a new one, or set the date in Settings.'}
              </Text>
              {dateVote.options.map((o) => (
                <View key={o.id} style={{ gap: space.xs }}>
                  <Text style={[bodyText, { fontWeight: '600' }]}>
                    {o.past ? `${o.whenLabel} · passed` : o.whenLabel}
                  </Text>
                  <Text style={mutedText}>{votesLabel(o.count)}</Text>
                  {o.voters.length > 0 ? <Text style={bodyText}>{o.voters.map((v) => v.name).join(', ')}</Text> : null}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg }}>
                    {dateVote.canPick && !o.past ? (
                      <View style={{ flex: 1 }}>
                        <Button
                          title="Pick this date"
                          accessibilityLabel={`Pick ${o.whenLabel}`}
                          disabled={isBusy('dates')}
                          onPress={() => pickDate(o.id)}
                        />
                      </View>
                    ) : null}
                    {dateVote.options.length > 1 ? (
                      <TextLink
                        label="Remove"
                        accessibilityLabel={`Remove ${o.whenLabel}`}
                        danger
                        disabled={isBusy('dates')}
                        onPress={() => removeDate(o.id, o.whenLabel, o.count)}
                      />
                    ) : null}
                  </View>
                </View>
              ))}
              {voters.length > 0 ? (
                <View style={{ gap: space.xs }}>
                  <Text style={[bodyText, { fontWeight: '600' }]}>Who voted</Text>
                  {voters.map((v) => (
                    <View key={v.key} style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg }}>
                      <Text style={[bodyText, { flex: 1 }]}>{v.name}</Text>
                      <TextLink
                        label="Remove"
                        accessibilityLabel={`Remove ${v.name} from the party`}
                        danger
                        disabled={isBusy('dates')}
                        onPress={() => removeVoter(v.name, v.voteId)}
                      />
                    </View>
                  ))}
                </View>
              ) : null}
              {dateVote.canAddOption ? (
                <>
                  <WhenField label="Offer another date" value={newDate} onChange={setNewDate} bleed={CARD_PADDING} />
                  <Button
                    title="Add date"
                    variant="secondary"
                    busy={isBusy('dates')}
                    onPress={() => void addDate()}
                  />
                </>
              ) : null}
            </>
          )}
        </Card>
      ) : null}

      {/* Notifications reach only a signed-in owner's phone (push.ts on the server). */}
      {session.status === 'signedOut' ? (
        <Card>
          <Text style={bodyText}>Get told when guests reply. Sign in to turn on notifications.</Text>
          <Button title="Sign in" variant="secondary" onPress={() => router.push('/signin')} />
        </Card>
      ) : session.status === 'signedIn' && view.account.kind === 'signed-in' && goToSettings ? (
        <Card>
          <Text style={bodyText}>Save this party to your account to get told when guests reply.</Text>
          <Button title="Open Settings" variant="secondary" onPress={goToSettings} />
        </Card>
      ) : null}

      {view.isOver ? (
        <Card title="Host this again">
          <Button title="Host this again" onPress={() => router.push({ pathname: '/create', params: { from: slug } })} />
        </Card>
      ) : null}

      {passOn?.canSet || nextParty ? (
        <Card title="Pass it on">
          {passedOn ? (
            <>
              <Text style={mutedText}>
                Send this to the group. A guest who picks it up starts the next one with this party’s name and
                bring-list, never the place, the guest list or anyone’s email.
              </Text>
              <Text style={bodyText}>{message}</Text>
              <View style={{ flexDirection: large ? 'column' : 'row', gap: space.sm }}>
                <View style={large ? undefined : { flex: 1 }}>
                  <Button title="WhatsApp" onPress={() => sharePassOn('whatsapp')} />
                </View>
                <View style={large ? undefined : { flex: 1 }}>
                  <Button title="Share…" variant="secondary" onPress={() => sharePassOn('share_sheet')} />
                </View>
              </View>
              <Button
                title={messageCopied ? 'Copied!' : 'Copy message'}
                variant="secondary"
                onPress={() => sharePassOn('copy')}
              />
              <TextLink
                label="Stop passing it on"
                disabled={isBusy('passOn')}
                onPress={() => void togglePassOn(false)}
              />
            </>
          ) : passOn?.canSet ? (
            <>
              <Text style={mutedText}>
                Hand the next one to a guest. They start with this party’s name and bring-list, never the place, the
                guest list or anyone’s email.
              </Text>
              <Button title="Pass it on" busy={isBusy('passOn')} onPress={() => void togglePassOn(true)} />
            </>
          ) : null}
          {nextParty ? (
            <View style={{ gap: space.xs }}>
              <Text style={[bodyText, { fontWeight: '600' }]}>{nextPartyHeading(nextParty.hostName)}</Text>
              <Text style={bodyText}>{nextParty.title}</Text>
              <Text style={mutedText}>Your party’s page links to it.</Text>
              <View style={{ flexDirection: 'row', gap: space.lg }}>
                {/* Guest pages stay on the web. */}
                <TextLink
                  label="Open"
                  role="link"
                  accessibilityLabel={`Open ${nextParty.title}`}
                  onPress={() =>
                    void openOnWeb(`${SITE_URL}/p/${nextParty.slug}`).then(
                      (opened) => opened || feedback.fail("Couldn't open a web browser on this phone."),
                      () => feedback.fail("Couldn't open a web browser on this phone."),
                    )
                  }
                />
                <TextLink label="Remove link" danger disabled={isBusy('passOn')} onPress={removeNextLink} />
              </View>
            </View>
          ) : null}
        </Card>
      ) : null}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        <Tile label="Going" value={going} large={large} />
        <Tile label="Maybe" value={maybe} large={large} />
        <Tile label="Items open" value={needed.length} large={large} />
        <Tile label="Songs" value={view.songs.length} large={large} />
      </View>

      {/* The server's proposal (older servers send none). Guests see no change until
          the host taps Update list. */}
      {enough ? (
        <Card title="Have we got enough?">
          <Text style={[bodyText, { fontWeight: '600' }]}>
            {enough.headcountLabel}. {enough.changes.map((c) => c.label).join(', ')}
          </Text>
          <Text style={mutedText}>Guests see the new amounts once you update the list.</Text>
          <View style={{ flexDirection: large ? 'column' : 'row', gap: space.sm }}>
            <View style={large ? undefined : { flex: 1 }}>
              <Button
                title="Update list"
                busy={answering === 'update'}
                disabled={isBusy('enough')}
                onPress={() => void answerEnough(false)}
              />
            </View>
            <View style={large ? undefined : { flex: 1 }}>
              <Button
                title="Keep as is"
                variant="secondary"
                busy={answering === 'keep'}
                disabled={isBusy('enough')}
                onPress={() => void answerEnough(true)}
              />
            </View>
          </View>
        </Card>
      ) : null}

      <Card title="Still needed">
        {view.items.length === 0 ? (
          <Empty>No items on the bring-list yet.</Empty>
        ) : needed.length === 0 ? (
          <Text style={bodyText}>Everything's sorted ✓</Text>
        ) : (
          needed.map((it) => (
            <View key={it.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
              <ItemIcon name={it.name} icon={it.icon} />
              <Text style={[bodyText, { flex: 1 }]}>{it.name}</Text>
              <Text style={mutedText}>
                {it.qty_needed - it.remaining} of {it.qty_needed}
              </Text>
            </View>
          ))
        )}
      </Card>

      <Card title="Responses">
        {view.rsvps.length === 0 ? (
          <Empty>No replies yet. Share the guest link to get things going.</Empty>
        ) : (
          (
            [
              ['yes', 'Going'],
              ['maybe', 'Maybe'],
              ['no', "Can't"],
            ] as const
          ).map(([st, label]) => {
            const names = view.rsvps.filter((r) => r.status === st).map((r) => r.guest_name)
            return (
              // The label sits above the names at large text sizes, beside them otherwise.
              <View key={st} style={{ flexDirection: large ? 'column' : 'row', gap: large ? 0 : space.md }}>
                <Text style={[bodyText, { fontWeight: '600', minWidth: large ? undefined : 64 }]}>{label}</Text>
                <Text style={[bodyText, { flex: large ? undefined : 1 }]}>{names.length ? names.join(', ') : '—'}</Text>
              </View>
            )
          })
        )}
      </Card>

      <Card title="Recent updates">
        <Field
          label="Post an update"
          value={text}
          onChangeText={setText}
          multiline
          maxLength={ANNOUNCEMENT_MAX_CHARS}
          style={{ minHeight: 80, textAlignVertical: 'top', paddingTop: space.sm }}
        />
        <Text style={mutedText}>
          {text.length}/{ANNOUNCEMENT_MAX_CHARS}
        </Text>
        <Toggle label="Email guests" value={email} onValueChange={setEmail} />
        <Button title="Post update" disabled={!text.trim()} busy={isBusy('post')} onPress={post} />
        {view.announcements.map((a) => (
          <View key={a.id} style={{ gap: space.xs }}>
            <Text style={bodyText}>{a.body}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.lg }}>
              <Text style={mutedText}>{a.whenLabel}</Text>
              <TextLink
                label="Delete"
                accessibilityLabel={`Delete update: ${a.body}`}
                danger
                onPress={() => removal(`ann:${a.id}`, 'Update deleted', 'announcements/delete', { announcement_id: a.id })}
              />
            </View>
          </View>
        ))}
      </Card>

      <Button title={copied ? 'Copied!' : 'Copy guest link'} variant="secondary" onPress={copy} />
    </View>
  )
}
