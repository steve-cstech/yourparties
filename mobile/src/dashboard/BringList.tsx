import { useState } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import { guessItemIcon, type ItemIconKey } from '../../../src/lib/item-icons'
import { IconPickerSheet, ItemIcon } from '../icons'
import { Tappable } from '../tappable'
import { colors, radius, space } from '../theme'
import { bodyText, Button, Card, Empty, Field, mutedText, TextLink } from '../ui'
import { useOps, type PanelProps } from '../host-view'
import { LARGE_TEXT } from './layout'

// "1 for every N guests" (items.per_guests): optional on a new item, and on an amount
// edit, where blank clears the rule ('none', as on the web) — an amount typed by hand
// is the host's, or the enough card would at once offer to undo the edit.
const RULE_LABEL = 'One for every how many guests (optional)'

// Busy keys: 'add', and one per item (its icon, its amount, its removal).
export function BringList({ view, run }: PanelProps) {
  const [name, setName] = useState('')
  const [qty, setQty] = useState('1')
  const [rule, setRule] = useState('')
  // The item whose amount is open for editing, with what's typed so far.
  const [editing, setEditing] = useState<{ id: string; qty: string; rule: string } | null>(null)
  const [icon, setIcon] = useState<ItemIconKey | null>(null)
  // Whose icon the picker is choosing: an item's id, 'new' for the item being added, or closed.
  const [picking, setPicking] = useState<string | 'new' | null>(null)
  // An item's picked icon shows at once and is dropped again if the save fails.
  const [picked, setPicked] = useState<Record<string, ItemIconKey>>({})
  const { isBusy, op, removal } = useOps(run)
  const large = useWindowDimensions().fontScale >= LARGE_TEXT

  async function add() {
    const fields = { name: name.trim(), qty_needed: qty, icon: icon ?? undefined, per_guests: rule.trim() || undefined }
    if ((await op('add', 'items', fields, 'Item added ✓')) !== null) return
    setName('')
    setQty('1')
    setRule('')
    setIcon(null)
  }

  async function saveAmount() {
    if (!editing) return
    const e = editing
    const fields = { item_id: e.id, qty_needed: e.qty.trim(), per_guests: e.rule.trim() || 'none' }
    // The server's notice (an amount raised to what guests already claimed) shows in the bar.
    if ((await op(`item:${e.id}`, 'items/qty', fields, 'Amount saved ✓')) === null) {
      setEditing((cur) => (cur?.id === e.id ? null : cur))
    }
  }

  async function onPick(k: ItemIconKey) {
    if (picking === 'new') return setIcon(k)
    if (!picking) return
    const id = picking
    setPicked((p) => ({ ...p, [id]: k }))
    const failed = await op(`item:${id}`, 'items/icon', { item_id: id, icon: k })
    // Kept on success (the reloaded view carries the same icon); dropped on failure.
    if (failed !== null)
      setPicked((p) => {
        const next = { ...p }
        delete next[id]
        return next
      })
  }

  const iconOf = (it: { id: string; icon: ItemIconKey | null }) => picked[it.id] ?? it.icon
  const target = picking && picking !== 'new' ? view.items.find((i) => i.id === picking) : undefined

  return (
    <View style={{ gap: space.lg }}>
      <Card title="Add an item">
        <View style={{ flexDirection: large ? 'column' : 'row', alignItems: large ? 'stretch' : 'center', gap: space.md }}>
          <Tappable
            feedback="scale"
            accessibilityRole="button"
            accessibilityLabel="Choose an icon for the new item"
            onPress={() => setPicking('new')}
            style={[iconButton, { borderWidth: 1, borderColor: colors.line }, large && { alignSelf: 'flex-start' }]}
          >
            <ItemIcon name={name} icon={icon} />
          </Tappable>
          <View style={large ? undefined : { flex: 1 }}>
            <Field label="New item" value={name} onChangeText={setName} maxLength={120} />
          </View>
          {/* A minimum, not a fixed width: at large text sizes the label needs more. */}
          <View style={{ minWidth: 72 }}>
            <Field label="Quantity needed" value={qty} onChangeText={setQty} keyboardType="number-pad" />
          </View>
        </View>
        {/* Optional: the amount then follows who's coming, through the enough card. */}
        <Field label={RULE_LABEL} value={rule} onChangeText={setRule} keyboardType="number-pad" maxLength={4} />
        <Button title="Add" disabled={!name.trim()} busy={isBusy('add')} onPress={add} />
      </Card>

      <Card>
        {view.items.length === 0 ? <Empty>No items on the bring-list yet.</Empty> : null}
        {view.items.map((it) => {
          return (
            <View key={it.id} style={{ gap: space.xs }}>
              {/* The name has its own line beside the icon, and the count, Change and
                  Remove go on a line under it. Side by side, the count and links took
                  most of a phone's width and the name wrapped a letter or two per line
                  (seen on Android, 2026-11-26). The line under it wraps as a whole
                  rather than running off the card at very large text sizes. */}
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.md }}>
                <Tappable
                  feedback="scale"
                  accessibilityRole="button"
                  accessibilityLabel={`Change icon for ${it.name}`}
                  disabled={isBusy(`item:${it.id}`)}
                  onPress={() => setPicking(it.id)}
                  style={iconButton}
                >
                  <ItemIcon name={it.name} icon={iconOf(it)} />
                </Tappable>
                <View testID={`item-body-${it.id}`} style={{ flex: 1, minWidth: 0, gap: space.xs, paddingTop: space.xs }}>
                  <Text testID={`item-name-${it.id}`} style={[bodyText, { fontWeight: '600' }]}>
                    {it.name}
                  </Text>
                  <View testID={`item-tail-${it.id}`} style={tailRow}>
                    <Text style={mutedText}>
                      {it.qty_needed - it.remaining} of {it.qty_needed} claimed
                    </Text>
                    {/* Change and Remove move as a pair: wrapped one by one, Remove was
                        left alone on a line under a wide count. */}
                    <View testID={`item-links-${it.id}`} style={linksRow}>
                      <TextLink
                        label="Change"
                        accessibilityLabel={`Change how many ${it.name} are needed (${it.qty_needed}${it.perGuests ? `, 1 for every ${it.perGuests} guests` : ''})`}
                        disabled={isBusy(`item:${it.id}`)}
                        onPress={() => setEditing({ id: it.id, qty: String(it.qty_needed), rule: '' })}
                      />
                      <TextLink
                        label="Remove"
                        accessibilityLabel={`Remove ${it.name}`}
                        danger
                        disabled={isBusy(`item:${it.id}`)}
                        onPress={() => removal(`item:${it.id}`, 'Item removed', 'items/remove', { item_id: it.id })}
                      />
                    </View>
                  </View>
                </View>
              </View>
              {editing?.id === it.id ? (
                <View style={{ gap: space.sm, paddingLeft: 44 + space.md }}>
                  <Field
                    label={`How many ${it.name} are needed`}
                    value={editing.qty}
                    onChangeText={(v) => setEditing({ ...editing, qty: v })}
                    keyboardType="number-pad"
                    autoFocus
                  />
                  <Field
                    label={`${it.name}: one for every how many guests (optional)`}
                    value={editing.rule}
                    onChangeText={(v) => setEditing({ ...editing, rule: v })}
                    keyboardType="number-pad"
                    maxLength={4}
                  />
                  {it.perGuests ? (
                    <Text style={mutedText}>Was 1 for every {it.perGuests} guests. Leave blank to keep the amount as typed.</Text>
                  ) : null}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg }}>
                    <View style={{ flex: 1 }}>
                      <Button title="Save" disabled={!editing.qty.trim()} busy={isBusy(`item:${it.id}`)} onPress={saveAmount} />
                    </View>
                    <TextLink label="Cancel" size="body" onPress={() => setEditing(null)} />
                  </View>
                </View>
              ) : null}
              {it.claims.map((c) => (
                <Text key={c.id} style={[mutedText, { paddingLeft: 44 + space.md }]}>
                  {c.guest_name} · {c.qty}
                </Text>
              ))}
            </View>
          )
        })}
      </Card>

      <IconPickerSheet
        visible={picking !== null}
        value={target ? iconOf(target) : icon}
        guess={guessItemIcon(target ? target.name : name)}
        onPick={(k) => void onPick(k)}
        onClose={() => setPicking(null)}
      />
    </View>
  )
}

const tailRow = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  columnGap: space.lg,
  rowGap: space.xs,
} as const
const linksRow = { flexDirection: 'row', alignItems: 'center', gap: space.lg } as const

// A 44pt target around the 24pt icon.
const iconButton = { width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' } as const
