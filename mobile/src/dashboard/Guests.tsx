import { useMemo, useState } from 'react'
import { Image, StyleSheet, Text, View } from 'react-native'
import type { RsvpStatus } from '../../../src/lib/types'
import type { HostPhotoView } from '../../../src/lib/app-api-types'
import { colors, radius, space, type } from '../theme'
import { bodyText, Button, Card, Chip, confirmDestructive, Empty, Field, mutedText, OptionsSheet, TextLink, type Sheet } from '../ui'
import { Tappable } from '../tappable'
import { useOps, type PanelProps } from '../host-view'
import { api, describeError, type ReportReason } from '../api'
import { withCapability } from '../capability'

// The web report form's reasons, in its order and words.
const REPORT_REASONS: [ReportReason, string][] = [
  ['spam', 'Spam or a scam'],
  ['harassment', 'Bullying or harassment'],
  ['safety', 'Something unsafe or illegal'],
  ['other', 'Something else'],
]
const REPORTED = "Thanks. We'll take a look."

// What "Remove from party" sends (the web's rule): the RSVP id, else the first claim,
// else the first song. A name-keyed row (a song the host added) has none.
type RemoveField = 'rsvp_id' | 'claim_id' | 'song_id' | 'photo_id'
export type RemoveId = { field: RemoveField; id: string }
// The web's removeGuestConfirm (HostAdmin.tsx), split: Android cuts a long Alert
// title off, so the title is the question and the consequences are the message.
export const removeGuestTitle = (name: string) => `Remove ${name}?`
export const REMOVE_GUEST_MESSAGE =
  "Their RSVP, what they're bringing, their songs and photos will be deleted, and they won't be able to add anything else to this party."

type Filter = 'all' | RsvpStatus
const FILTERS: [Filter, string][] = [
  ['all', 'All'],
  ['yes', 'Going'],
  ['maybe', 'Maybe'],
  ['no', "Can't"],
]
const STATUS_LABEL: Record<RsvpStatus, string> = { yes: 'Going', maybe: 'Maybe', no: "Can't" }

interface Guest {
  key: string
  name: string
  rsvpId: string | null
  status: RsvpStatus | null
  partySize: number
  claims: { id: string; item: string; qty: number }[]
  songIds: string[]
  // Null for a row keyed by name only (songs the host added): no guest to remove.
  hasGuest: boolean
}

// Busy keys: one per guest row (its menu, its claims, reassigning), one per song,
// one per photo and one per food need ('food:<need>'). Removing an RSVP, a claim or a song waits for its Undo;
// removing the guest or a photo asks first instead (they block a guest, or delete
// a stored file).
export function Guests({ view, run, slug }: PanelProps) {
  const [filter, setFilter] = useState<Filter>('all')
  // The open options sheet (guest menu, photo menu, report reasons), if any.
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [reassign, setReassign] = useState<{ claimId: string; name: string; key: string } | null>(null)
  const { isBusy, op, removal, feedback } = useOps(run)

  // Grouped by guestKey, never by name: two guests called Sam stay two rows.
  const guests = useMemo<Guest[]>(() => {
    const map = new Map<string, Guest>()
    const get = (key: string, name: string) => {
      let g = map.get(key)
      if (!g) {
        g = { key, name, rsvpId: null, status: null, partySize: 1, claims: [], songIds: [], hasGuest: !key.startsWith('name:') }
        map.set(key, g)
      }
      return g
    }
    for (const r of view.rsvps) {
      const g = get(r.guestKey, r.guest_name)
      g.name = r.guest_name
      g.rsvpId = r.id
      g.status = r.status
      g.partySize = r.party_size
    }
    for (const it of view.items) {
      for (const c of it.claims) get(c.guestKey, c.guest_name).claims.push({ id: c.id, item: it.name, qty: c.qty })
    }
    for (const s of view.songs) {
      if (s.added_by_name) get(s.guestKey ?? `name:${s.added_by_name}`, s.added_by_name).songIds.push(s.id)
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [view.rsvps, view.items, view.songs])

  const shown = filter === 'all' ? guests : guests.filter((g) => g.status === filter)

  const removeIdFor = (g: Guest): RemoveId | null => {
    if (!g.hasGuest) return null
    if (g.rsvpId) return { field: 'rsvp_id', id: g.rsvpId }
    if (g.claims[0]) return { field: 'claim_id', id: g.claims[0].id }
    if (g.songIds[0]) return { field: 'song_id', id: g.songIds[0] }
    return null
  }

  function removeGuest(name: string, target: RemoveId, busyKey: string) {
    confirmDestructive(removeGuestTitle(name), REMOVE_GUEST_MESSAGE, 'Remove', () => void op(busyKey, 'guests/remove', { [target.field]: target.id }))
  }

  // Report to YourParties (App Store 1.2): pick a reason, then it's filed with the
  // guest's name or the photo, and the founders are alerted.
  function report(about: { detail?: string; photo_id?: string }) {
    setSheet({
      title: 'Report to YourParties',
      message: "What's wrong?",
      options: REPORT_REASONS.map(([reason, text]) => ({
        text,
        onPress: () => {
          const ticket = feedback.begin()
          withCapability(slug, (c) => api.report(slug, { reason, ...about }, c)).then(
            () => feedback.say(REPORTED, ticket),
            (err) => feedback.fail(describeError(err)),
          )
        },
      })),
    })
  }

  function menu(g: Guest) {
    const target = removeIdFor(g)
    setSheet({
      title: g.name,
      options: [
        ...(g.rsvpId
          ? [{ text: 'Remove RSVP', destructive: true, onPress: () => removal(`rsvp:${g.rsvpId}`, 'RSVP removed', 'rsvps/delete', { rsvp_id: g.rsvpId! }) }]
          : []),
        ...(target
          ? [
              { text: 'Remove from party…', destructive: true, onPress: () => removeGuest(g.name, target, `guest:${g.key}`) },
              { text: 'Report…', onPress: () => report({ detail: `Guest: ${g.name}` }) },
            ]
          : []),
      ],
    })
  }

  function photoMenu(p: HostPhotoView) {
    const name = p.added_by_name ?? 'this guest'
    setSheet({
      title: `Photo by ${p.added_by_name ?? 'a guest'}`,
      options: [
        {
          text: 'Remove photo',
          destructive: true,
          onPress: () =>
            confirmDestructive('Remove this photo?', 'This cannot be undone.', 'Remove', () =>
              void op(`photo:${p.id}`, 'photos/delete', { photo_id: p.id }, 'Photo removed ✓'),
            ),
        },
        // A photo the host added has no uploader to remove.
        ...(p.byGuest
          ? [{ text: 'Remove uploader…', destructive: true, onPress: () => removeGuest(name, { field: 'photo_id', id: p.id }, `photo:${p.id}`) }]
          : []),
        { text: 'Report photo…', onPress: () => report({ photo_id: p.id }) },
      ],
    })
  }

  // "Add to list" on the food-needs card: the server names and sizes the item (the
  // button reads what it will add, from the view). Removals still waiting on their
  // Undo are sent first, as on the web, since the server counts from its tables.
  function addFoodItem(need: string) {
    void op(`food:${need}`, 'items/food', { need }, 'Added to the bring-list ✓', feedback.flush)
  }

  async function saveReassign() {
    if (!reassign) return
    const r = reassign
    if ((await op(r.key, 'claims/reassign', { claim_id: r.claimId, guest_name: r.name.trim() }, 'Reassigned ✓')) === null) {
      setReassign(null)
    }
  }

  return (
    <View style={{ gap: space.lg }}>
      <OptionsSheet sheet={sheet} onClose={() => setSheet(null)} />
      <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
        {FILTERS.map(([key, label]) => (
          <Chip key={key} label={label} selected={filter === key} onPress={() => setFilter(key)} />
        ))}
      </View>

      <Card>
        {shown.length === 0 ? (
          <Empty>{guests.length === 0 ? 'No guests yet.' : 'Nobody in this group yet.'}</Empty>
        ) : (
          shown.map((g) => {
            const busy = isBusy(`guest:${g.key}`)
            return (
              <View key={g.key} testID="guest-row" style={{ gap: space.xs }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, flexWrap: 'wrap' }}>
                  <Text style={[bodyText, { flex: 1, minWidth: 120, fontWeight: '600' }]}>{g.name}</Text>
                  <Text style={mutedText}>{g.status ? `${STATUS_LABEL[g.status]} · ${g.partySize}` : 'No RSVP'}</Text>
                  {g.rsvpId || removeIdFor(g) ? (
                    <Tappable
                      feedback="scale"
                      accessibilityRole="button"
                      accessibilityLabel={`Options for ${g.name}`}
                      accessibilityState={{ disabled: busy }}
                      disabled={busy}
                      onPress={() => menu(g)}
                      style={s.more}
                    >
                      <Text style={{ fontSize: type.heading, color: colors.ink }}>···</Text>
                    </Tappable>
                  ) : null}
                </View>
                {g.claims.map((c) => (
                  <View key={c.id} style={{ gap: space.xs, paddingLeft: space.md }}>
                    <Text style={bodyText}>
                      {c.qty} × {c.item}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: space.lg, flexWrap: 'wrap' }}>
                      <TextLink
                        label={`Reassign ${c.item}…`}
                        disabled={busy}
                        onPress={() => setReassign({ claimId: c.id, name: g.name, key: `guest:${g.key}` })}
                      />
                      <TextLink
                        label={`Remove ${c.item}`}
                        danger
                        disabled={busy}
                        onPress={() => removal(`claim:${c.id}`, 'Claim removed', 'claims/delete', { claim_id: c.id })}
                      />
                    </View>
                    {reassign?.claimId === c.id ? (
                      <View style={{ gap: space.sm }}>
                        <Field
                          label="Reassign to"
                          value={reassign.name}
                          onChangeText={(name) => setReassign({ ...reassign, name })}
                        />
                        <Button title="Save" disabled={!reassign.name.trim()} busy={busy} onPress={saveReassign} />
                      </View>
                    ) : null}
                  </View>
                ))}
              </View>
            )
          })
        )}
      </Card>

      {/* Host-only: what guests ticked when replying (older servers send none). */}
      {view.foodNeeds ? (
        <Card title="Food needs">
          <Text style={mutedText}>
            {view.foodNeeds.summary}. Only you see these. An item you add goes on the bring list every guest sees; for a
            nut allergy, halal or kosher it asks for one, not how many ticked it.
          </Text>
          {view.foodNeeds.needs.map((n) => (
            <View key={n.key} testID={`food-need-${n.key}`} style={{ gap: space.xs }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, flexWrap: 'wrap' }}>
                <Text style={[bodyText, { flex: 1, minWidth: 120, fontWeight: '600' }]}>
                  {n.label} <Text style={mutedText}>×{n.count}</Text>
                </Text>
                {n.covered ? <Text style={bodyText}>On the list ✓</Text> : null}
              </View>
              <Text style={mutedText}>{n.names.join(', ')}</Text>
              {n.covered ? null : (
                <Button
                  title={`Add ${n.itemName} ×${n.itemQty}`}
                  variant="secondary"
                  busy={isBusy(`food:${n.key}`)}
                  onPress={() => addFoodItem(n.key)}
                />
              )}
            </View>
          ))}
        </Card>
      ) : null}

      <Card title="Playlist">
        {view.songs.length === 0 ? <Text style={mutedText}>No songs yet.</Text> : null}
        {view.songs.map((x) => (
          <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={bodyText}>{x.title}</Text>
              <Text style={mutedText}>
                {[x.artist, x.added_by_name ? `added by ${x.added_by_name}` : null].filter(Boolean).join(' · ')}
              </Text>
            </View>
            {/* "Remove" alone on screen: with the title in it, a long title made the
                link wide enough to squeeze the song into a sliver beside it. */}
            <TextLink
              label="Remove"
              accessibilityLabel={`Remove ${x.title}`}
              danger
              onPress={() => removal(`song:${x.id}`, 'Song removed', 'songs/delete', { song_id: x.id })}
            />
          </View>
        ))}
        <Text style={mutedText}>Export to Spotify from the web dashboard: Settings, Open on the web.</Text>
      </Card>

      <Card title="Guest photos">
        {view.photos.length === 0 ? (
          <Text style={mutedText}>Photos appear here once the party is over and guests add them.</Text>
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {view.photos.map((p) => (
              // A tap opens the photo's options (a long press does too); the "···"
              // badge says there's something there.
              <Tappable
                key={p.id}
                feedback="scale"
                accessibilityRole="button"
                accessibilityLabel={`Photo by ${p.added_by_name ?? 'guest'}. Options.`}
                accessibilityState={{ disabled: isBusy(`photo:${p.id}`) }}
                disabled={isBusy(`photo:${p.id}`)}
                onPress={() => photoMenu(p)}
                onLongPress={() => photoMenu(p)}
              >
                <Image source={{ uri: p.image_url }} style={s.photo} />
                <View style={s.badge} accessibilityElementsHidden importantForAccessibility="no">
                  <Text style={s.badgeText}>···</Text>
                </View>
              </Tappable>
            ))}
          </View>
        )}
      </Card>
    </View>
  )
}

const s = StyleSheet.create({
  more: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  photo: { width: 96, height: 96, borderRadius: radius.sm },
  badge: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    paddingHorizontal: 6,
    borderRadius: radius.sm,
    backgroundColor: 'rgba(31,18,12,0.7)',
  },
  badgeText: { color: '#fff', fontSize: type.small, fontWeight: '800' },
})
