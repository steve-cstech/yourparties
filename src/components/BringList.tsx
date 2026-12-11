'use client'

import { useId, useRef, useState, useTransition, type KeyboardEvent, type RefObject } from 'react'
import { claimItem, unclaimItem, updateClaim } from '@/actions/claims'
import { orOffline } from '@/lib/offline'
import { bringListIntro } from '@/lib/claims-text'
import { orderItems, rankOf } from '@/lib/bring-order'
import type { ClaimView, ItemView, TemplateKey } from '@/lib/types'
import { ItemIcon } from './icons'
import { LiveError } from './LiveError'
import { Stepper } from './Stepper'
import { useFocusKeeper } from './use-focus-keeper'

export type ItemOptAction =
  | { type: 'claim'; itemId: string; name: string }
  | { type: 'update'; itemId: string; claimId: string; qty: number }
  | { type: 'unclaim-mine'; itemId: string }

// Optimistic bring-list reducer. GuestBoard owns the useOptimistic over the
// items so the RSVP summary and the intro strip move with the row. 'update'
// folds the guest's own claims into one row (the new UI holds one claim per
// item; legacy duplicates merge on save) — update_claim does the same in SQL.
export function applyItemsOpt(cur: ItemView[], action: ItemOptAction): ItemView[] {
  return cur.map((it) => {
    if (it.id !== action.itemId) return it
    if (action.type === 'claim') {
      const claim: ClaimView = { id: 'optimistic', guest_name: action.name, qty: 1, mine: true }
      return { ...it, remaining: it.remaining - 1, claims: [...it.claims, claim] }
    }
    const firstMineIdx = it.claims.findIndex((c) => c.mine)
    if (firstMineIdx < 0) return it
    if (action.type === 'unclaim-mine') {
      const mineQty = it.claims.reduce((s, c) => s + (c.mine ? c.qty : 0), 0)
      return { ...it, remaining: it.remaining + mineQty, claims: it.claims.filter((c) => !c.mine) }
    }
    const oldQty = it.claims.reduce((s, c) => s + (c.mine ? c.qty : 0), 0)
    const claims = it.claims
      .map((c, i) =>
        i === firstMineIdx
          ? { ...c, id: action.claimId, qty: action.qty }
          : c.mine
            ? null
            : c,
      )
      .filter((c): c is ClaimView => c !== null)
    return { ...it, remaining: it.remaining + oldQty - action.qty, claims }
  })
}

export function BringList({
  slug,
  items,
  addOpt,
  name,
  onDone,
  templateKey,
  hostName,
  onNeedName,
}: {
  slug: string
  items: ItemView[]
  addOpt: (a: ItemOptAction) => void
  name: string
  onDone: () => void
  templateKey: TemplateKey | null
  hostName: string | null
  // Takes the guest to the name field when they tap a claim with no name.
  onNeedName?: () => void
}) {
  // One edit row open at a time, across the whole list.
  const [openId, setOpenId] = useState<string | null>(null)
  const hasName = name.trim().length > 0

  // Open items first, then fully-claimed — but frozen at first render for the
  // whole visit (see bring-order.ts): a row the guest just filled stays under
  // their finger instead of jumping to the bottom. The first render's items are
  // the server's (useOptimistic has nothing pending yet), never an optimistic copy.
  const [rank] = useState(() => rankOf(items))
  const sorted = orderItems(items, rank)

  // One strip whose words change but whose height doesn't (bringListIntro), so
  // the first claim never pushes the rows down under the guest's finger.
  const intro = bringListIntro(items, { hasName, templateKey, hostName })
  // The "add your name first" line is what a nameless claim button points at.
  const needNameId = useId()

  return (
    <div>
      {intro.kind === 'empty' && <p className="muted">Nothing on the list yet.</p>}
      {intro.kind === 'need-name' && (
        <p className="muted" id={needNameId}>
          Add your name first, then pick something to bring.
        </p>
      )}
      {/* With claims already listed the intro doesn't ask for a name, but an
          emptied name still sends every claim tap to the name field: keep its reason readable. */}
      {!hasName && intro.kind !== 'need-name' && (
        <span className="sr-only" id={needNameId}>
          Add your name first.
        </span>
      )}
      {intro.kind === 'strip' && (
        <div className="claim-summary">
          <span className="claim-summary__mine">{intro.lead}</span>
          <span className="claim-summary__open">{intro.open}</span>
        </div>
      )}
      <ul className="list">
        {sorted.map((it) => (
          <ItemRow
            key={it.id}
            slug={slug}
            item={it}
            name={name}
            onDone={onDone}
            addOpt={addOpt}
            open={openId === it.id}
            setOpen={setOpenId}
            needNameId={hasName ? undefined : needNameId}
            onNeedName={onNeedName}
          />
        ))}
      </ul>
      {intro.kind === 'strip' && intro.footnote && <p className="hint bring-footnote">{intro.footnote}</p>}
    </div>
  )
}

function ItemRow({
  slug,
  item,
  name,
  onDone,
  addOpt,
  open,
  setOpen,
  needNameId,
  onNeedName,
}: {
  slug: string
  item: ItemView
  name: string
  onDone: () => void
  addOpt: (a: ItemOptAction) => void
  open: boolean
  setOpen: (id: string | null) => void
  // Set while the guest has no name: why the claim button sends them to the name field.
  needNameId?: string
  onNeedName?: () => void
}) {
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const changeRef = useRef<HTMLButtonElement>(null)
  const claimRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  // Each of the row's actions swaps out the control that was pressed ("I'll
  // bring this" becomes "Change", the edit row closes), so focus is moved to
  // its replacement instead of dropping to <body>.
  const keeper = useFocusKeeper()
  const hasName = name.trim().length > 0
  const mineClaims = item.claims.filter((c) => c.mine)
  const mineQty = mineClaims.reduce((s, c) => s + c.qty, 0)
  const mine = mineClaims.length > 0
  const full = item.remaining <= 0
  // The claim just tapped hasn't been saved yet. "Change" appears in the same
  // spot as "I'll bring this", so the second tap of a double-tap would land on it
  // and open the edit row; it stays inert until the claim is real.
  const claimInFlight = mineClaims.some((c) => c.id === 'optimistic')

  const doClaim = (origin: HTMLElement) => {
    // No name yet: a tap that did nothing read as broken. Take the guest to the
    // name field, where RsvpWidget says why (an error here in the row would
    // scroll itself back into view, away from the field).
    if (!hasName) {
      onNeedName?.()
      return
    }
    setError(null)
    // The optimistic claim swaps this button for "Change" at once.
    keeper.keep(origin, () => changeRef.current)
    start(async () => {
      addOpt({ type: 'claim', itemId: item.id, name })
      const fd = new FormData()
      fd.set('slug', slug)
      fd.set('item_id', item.id)
      fd.set('qty', '1')
      fd.set('guest_name', name)
      const res = await orOffline(claimItem(fd))
      if (!res.ok) {
        // The optimistic claim falls away, taking "Change" with it: back to the
        // claim button.
        keeper.keep(changeRef.current, () => claimRef.current)
        setError(res.error)
      } else onDone()
    })
  }

  // Save from the edit row: one claim per item, so the first of the guest's
  // claims is the row the RPC updates (it folds any legacy extras away).
  const saveQty = (qty: number, origin: HTMLElement) => {
    const claimId = mineClaims[0]?.id
    if (!claimId || qty === mineQty) return
    setError(null)
    // Saved, the edit row closes: focus goes to "Change".
    keeper.keep(origin, () => changeRef.current)
    start(async () => {
      addOpt({ type: 'update', itemId: item.id, claimId, qty })
      const fd = new FormData()
      fd.set('slug', slug)
      fd.set('claim_id', claimId)
      fd.set('qty', String(qty))
      const res = await orOffline(updateClaim(fd))
      if (!res.ok) {
        // The row stays open and Save (aria-disabled while busy) kept focus.
        keeper.cancel()
        setError(res.error)
      } else setOpen(null)
    })
  }

  // "I can't bring this after all" = all of my claims on this item go. Legacy
  // data can hold more than one; the new UI only ever surfaces the sum.
  const doUnclaimMine = (origin: HTMLElement) => {
    setError(null)
    // The optimistic release brings the claim button back, disabled until this
    // save settles; the keeper waits for it.
    keeper.keep(origin, () => claimRef.current)
    start(async () => {
      addOpt({ type: 'unclaim-mine', itemId: item.id })
      // Try every claim (one stale id mustn't strand the rest), but on any
      // failure leave the edit row open with the first error so the guest can
      // retry what's left.
      let firstError: string | null = null
      for (const c of mineClaims) {
        const fd = new FormData()
        fd.set('slug', slug)
        fd.set('claim_id', c.id)
        const res = await orOffline(unclaimItem(fd))
        if (!res.ok && firstError == null) firstError = res.error
      }
      if (firstError != null) {
        // The claims come back and the edit row with them: focus its release
        // link again so the guest can retry.
        keeper.keep(claimRef.current, () => cancelRef.current)
        setError(firstError)
      } else setOpen(null)
    })
  }

  const closeEdit = () => {
    setOpen(null)
    changeRef.current?.focus()
  }

  const claimants =
    item.claims.length === 0 ? (
      <span>Nobody yet</span>
    ) : (
      item.claims.map((c, i) => (
        <span key={c.id}>
          {i > 0 && ', '}
          {c.guest_name} · {c.qty}
          {c.mine && <span className="tag">you</span>}
        </span>
      ))
    )

  return (
    <li className={`item${mine ? ' item--mine' : ''}`}>
      <div className="item__row">
        <span className="item__icon" aria-hidden>
          <ItemIcon name={item.name} icon={item.icon} />
        </span>
        <div className="item__text">
          <span className="item__name">{item.name}</span>
          <span className="item__claimants">{claimants}</span>
        </div>
        <span className={`item__status${full ? ' item__status--done' : ''}`}>
          {full ? 'All sorted ✓' : `${item.remaining} more needed`}
        </span>
        {!mine && !full && (
          <button
            ref={claimRef}
            type="button"
            className="btn btn-sm btn-claim item__act"
            onClick={(e) => doClaim(e.currentTarget)}
            disabled={pending}
            aria-label={`I'll bring this: ${item.name}`}
            aria-describedby={hasName ? undefined : needNameId}
          >
            {pending ? '…' : "I'll bring this"}
          </button>
        )}
        {mine && (
          <button
            type="button"
            ref={changeRef}
            className={`btn btn-sm btn-change item__act${open ? ' btn-change--on' : ''}`}
            aria-expanded={open}
            aria-controls={`item-edit-${item.id}`}
            aria-disabled={claimInFlight || undefined}
            aria-label={`Change what you're bringing: ${item.name}`}
            onClick={() => {
              if (claimInFlight) return
              setOpen(open ? null : item.id)
            }}
          >
            Change
          </button>
        )}
      </div>
      {mine && open && (
        <EditRow
          item={item}
          mineQty={mineQty}
          // A claim still in flight has no real id to update or remove yet.
          busy={pending || mineClaims.some((c) => c.id === 'optimistic')}
          onSave={saveQty}
          onCancel={doUnclaimMine}
          onClose={closeEdit}
          cancelRef={cancelRef}
        />
      )}
      <LiveError error={error} />
    </li>
  )
}

// Mounts fresh on every open, so the draft qty always starts from the saved one.
// Busy and no-change states are aria-disabled, never disabled: Save is still
// focused when its own optimistic update makes the qty equal the saved one.
function EditRow({
  item,
  mineQty,
  busy,
  onSave,
  onCancel,
  onClose,
  cancelRef,
}: {
  item: ItemView
  mineQty: number
  busy: boolean
  onSave: (qty: number, origin: HTMLElement) => void
  onCancel: (origin: HTMLElement) => void
  onClose: () => void
  cancelRef: RefObject<HTMLButtonElement | null>
}) {
  const max = Math.max(1, item.remaining + mineQty)
  const [qty, setQty] = useState(() => Math.min(Math.max(1, mineQty), max))
  const labelId = useId()
  const saveOff = qty === mineQty || busy
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }
  return (
    <div
      className="item-edit"
      id={`item-edit-${item.id}`}
      role="group"
      aria-label={`Change what you're bringing for ${item.name}`}
      onKeyDown={onKey}
    >
      {item.qty_needed > 1 && (
        <>
          <span className="item-edit__label" id={labelId}>
            You&rsquo;re bringing
          </span>
          <Stepper value={qty} min={1} max={max} onChange={setQty} disabled={busy} large labelledBy={labelId} />
          <button
            type="button"
            className="btn btn-primary btn-sm item-edit__save"
            aria-disabled={saveOff || undefined}
            onClick={(e) => {
              if (!saveOff) onSave(qty, e.currentTarget)
            }}
          >
            Save
          </button>
        </>
      )}
      <button
        ref={cancelRef}
        type="button"
        className={`link-btn${item.qty_needed > 1 ? ' item-edit__cancel' : ' item-edit__cancel--solo'}`}
        aria-disabled={busy || undefined}
        onClick={(e) => {
          if (!busy) onCancel(e.currentTarget)
        }}
      >
        I can&rsquo;t bring this after all
      </button>
    </div>
  )
}
