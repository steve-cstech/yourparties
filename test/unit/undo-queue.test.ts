import { describe, expect, it } from 'vitest'
import { beginCommit, canUndo, emptyQueue, isStale, settle, startRemoval, takeTicket, undo } from '@/lib/undo-queue'

describe('undo queue', () => {
  it('a new removal is pending and can be undone', () => {
    const { queue, toCommit } = startRemoval(emptyQueue<string>(), 'rsvp-1')
    expect(toCommit).toBeNull()
    expect(canUndo(queue)).toBe(true)
    const u = undo(queue, queue.current!.id)
    expect(u.undone).toBe(true)
    expect(u.queue.current).toBeNull()
  })

  it('starting a second removal hands back the first to commit at once — one Undo on screen at a time', () => {
    const a = startRemoval(emptyQueue<string>(), 'rsvp-1')
    const b = startRemoval(a.queue, 'claim-2')
    expect(b.toCommit?.payload).toBe('rsvp-1')
    expect(b.queue.current?.payload).toBe('claim-2')
    expect(b.queue.current?.id).not.toBe(a.queue.current?.id)
  })

  it('commits a pending removal exactly once (timer and flush racing)', () => {
    const { queue } = startRemoval(emptyQueue<string>(), 'rsvp-1')
    const id = queue.current!.id
    const first = beginCommit(queue, id)
    expect(first.entry?.payload).toBe('rsvp-1')
    const second = beginCommit(first.queue, id)
    expect(second.entry).toBeNull()
  })

  it('cannot undo once the commit has started', () => {
    const { queue } = startRemoval(emptyQueue<string>(), 'rsvp-1')
    const id = queue.current!.id
    const committing = beginCommit(queue, id).queue
    expect(canUndo(committing)).toBe(false)
    expect(undo(committing, id).undone).toBe(false)
  })

  it('an undo of an older entry does nothing to the current one', () => {
    const a = startRemoval(emptyQueue<string>(), 'rsvp-1')
    const b = startRemoval(a.queue, 'claim-2')
    const u = undo(b.queue, a.queue.current!.id)
    expect(u.undone).toBe(false)
    expect(u.queue.current?.payload).toBe('claim-2')
  })

  it('a committed entry that is not current any more is not committed again', () => {
    const a = startRemoval(emptyQueue<string>(), 'rsvp-1')
    const b = startRemoval(a.queue, 'claim-2') // a handed back for commit
    expect(beginCommit(b.queue, a.queue.current!.id).entry).toBeNull()
  })

  it('settling clears the slot only for that entry', () => {
    const { queue } = startRemoval(emptyQueue<string>(), 'rsvp-1')
    const id = queue.current!.id
    const committing = beginCommit(queue, id).queue
    expect(settle(committing, id + 99).current).not.toBeNull()
    expect(settle(committing, id).current).toBeNull()
  })

  it('a removal started while another is committing leaves that commit alone', () => {
    const a = startRemoval(emptyQueue<string>(), 'rsvp-1')
    const committing = beginCommit(a.queue, a.queue.current!.id).queue
    const b = startRemoval(committing, 'claim-2')
    expect(b.toCommit).toBeNull()
    expect(b.queue.current?.payload).toBe('claim-2')
  })
})

describe('feedback from earlier actions', () => {
  // A write the host started BEFORE a removal must not replace that removal's
  // Undo toast when it finishes (e.g. a slow cover upload landing "Cover
  // updated" a second after "RSVP removed · Undo" appeared).
  it('is stale while a removal started after it is pending', () => {
    const t = takeTicket(emptyQueue<string>())
    const { queue } = startRemoval(t.queue, 'rsvp-1')
    expect(isStale(queue, t.ticket)).toBe(true)
  })

  it('is not stale when the action started after the pending removal', () => {
    const { queue } = startRemoval(emptyQueue<string>(), 'rsvp-1')
    const t = takeTicket(queue)
    expect(isStale(t.queue, t.ticket)).toBe(false)
  })

  it('is not stale once the removal is no longer pending', () => {
    const t = takeTicket(emptyQueue<string>())
    const { queue } = startRemoval(t.queue, 'rsvp-1')
    const committing = beginCommit(queue, queue.current!.id).queue
    expect(isStale(committing, t.ticket)).toBe(false)
    expect(isStale(emptyQueue<string>(), t.ticket)).toBe(false)
  })

  it('tickets and removals share one increasing counter', () => {
    const a = takeTicket(emptyQueue<string>())
    const r = startRemoval(a.queue, 'x')
    const b = takeTicket(r.queue)
    expect(a.ticket).toBeLessThan(r.queue.current!.id)
    expect(r.queue.current!.id).toBeLessThan(b.ticket)
  })
})
