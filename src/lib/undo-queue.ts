// The host dashboard's undo slot, as pure state transitions. Client-safe, no imports.
//
// A quick removal (an RSVP, a claim, a bring-list item) is not sent at once: the
// row hides, an "Undo" toast shows, and the delete is sent when the toast's time
// runs out — or sooner, when the host starts another removal, leaves the page or
// hides the tab. There is ONE slot: starting a second removal commits the first
// straight away, so there is never more than one Undo on screen, and an Undo can
// only ever cancel the removal it names.
//
//   pending ──(timer / flush / next removal)──▶ committing ──▶ settled (slot cleared)
//      └──(undo)──▶ cleared
//
// Undo is only possible while pending; a commit starts at most once.

export interface UndoEntry<P> {
  id: number
  payload: P
  state: 'pending' | 'committing'
}

export interface UndoQueue<P> {
  current: UndoEntry<P> | null
  nextId: number
}

export function emptyQueue<P>(): UndoQueue<P> {
  return { current: null, nextId: 1 }
}

export function canUndo<P>(q: UndoQueue<P>): boolean {
  return q.current?.state === 'pending'
}

// A new removal takes the slot. A removal still pending in it is handed back
// to be committed now (`toCommit`); one already committing just carries on.
export function startRemoval<P>(q: UndoQueue<P>, payload: P): { queue: UndoQueue<P>; toCommit: UndoEntry<P> | null } {
  const toCommit = q.current?.state === 'pending' ? { ...q.current, state: 'committing' as const } : null
  return {
    queue: { current: { id: q.nextId, payload, state: 'pending' }, nextId: q.nextId + 1 },
    toCommit,
  }
}

export function undo<P>(q: UndoQueue<P>, id: number): { queue: UndoQueue<P>; undone: boolean } {
  if (q.current?.id !== id || q.current.state !== 'pending') return { queue: q, undone: false }
  return { queue: { ...q, current: null }, undone: true }
}

// Move the named entry from pending to committing. Returns the entry only the
// first time, so a timer and a flush racing each other send the delete once.
export function beginCommit<P>(q: UndoQueue<P>, id: number): { queue: UndoQueue<P>; entry: UndoEntry<P> | null } {
  if (q.current?.id !== id || q.current.state !== 'pending') return { queue: q, entry: null }
  const entry = { ...q.current, state: 'committing' as const }
  return { queue: { ...q, current: entry }, entry }
}

// The commit finished (either way): free the slot if it still holds this entry.
export function settle<P>(q: UndoQueue<P>, id: number): UndoQueue<P> {
  return q.current?.id === id ? { ...q, current: null } : q
}

// Every host action takes a ticket from the same counter as the removals, so
// its feedback can tell whether a removal was started after it.
export function takeTicket<P>(q: UndoQueue<P>): { queue: UndoQueue<P>; ticket: number } {
  return { queue: { ...q, nextId: q.nextId + 1 }, ticket: q.nextId }
}

// True when a removal started AFTER the action holding `ticket` is still
// pending: that action's status message would only knock the Undo off screen
// (and so send the delete), so it is dropped instead.
export function isStale<P>(q: UndoQueue<P>, ticket: number): boolean {
  return q.current?.state === 'pending' && q.current.id > ticket
}
