'use client'

import { useState, useTransition, type FormEvent } from 'react'
import { submitReport } from '@/actions/reports'
import { orOffline } from '@/lib/offline'
import { LiveError } from './LiveError'
import { focusOnMount } from './use-focus-keeper'

const REASONS: { value: string; label: string }[] = [
  { value: 'spam', label: 'Spam or a scam' },
  { value: 'harassment', label: 'Bullying or harassment' },
  { value: 'safety', label: 'Something unsafe or illegal' },
  { value: 'other', label: 'Something else' },
]

// A report is a one-way action for the reporter, so on success we swap the form for a
// confirmation rather than re-rendering it — there is nothing to edit afterwards.
// Focus moves to the confirmation's heading (the focused Send button has gone),
// which is also how a screen reader hears it.
// With `photoId`, the report is about that one photo on the wall; the server
// re-checks it belongs to this party before storing it.
export function ReportForm({ slug, photoId }: { slug: string; photoId?: string }) {
  const [reason, setReason] = useState<string>('spam')
  const [detail, setDetail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [pending, start] = useTransition()

  if (done) {
    return (
      <section className="card">
        <h2 className="card__title" tabIndex={-1} ref={focusOnMount}>
          Thanks, we&rsquo;ve got it
        </h2>
        <p className="muted" style={{ marginTop: 0 }}>
          A human will look at this {photoId ? 'photo' : 'party'}. You don&rsquo;t need to do
          anything else.
        </p>
      </section>
    )
  }

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (pending) return
    setError(null)
    start(async () => {
      const fd = new FormData()
      fd.set('slug', slug)
      fd.set('reason', reason)
      if (photoId) fd.set('photo_id', photoId)
      if (detail.trim()) fd.set('detail', detail.trim())
      const res = await orOffline(submitReport(fd))
      if (!res.ok) setError(res.error)
      else setDone(true)
    })
  }

  return (
    <form className="card form" onSubmit={submit}>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label" style={{ padding: 0 }}>
          What&rsquo;s wrong?
        </legend>
        <div className="report-reasons">
          {REASONS.map((r) => (
            <label key={r.value} className="chip">
              <input
                type="radio"
                name="reason"
                value={r.value}
                checked={reason === r.value}
                onChange={() => setReason(r.value)}
              />
              <span>{r.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="label" style={{ marginTop: 16 }}>
        Anything else? <span className="optional">(optional)</span>
        <textarea
          className="input"
          rows={4}
          value={detail}
          maxLength={1000}
          placeholder="What should we know?"
          onChange={(e) => setDetail(e.target.value)}
        />
      </label>

      <button
        className="btn btn-primary btn-block"
        type="submit"
        aria-disabled={pending || undefined}
        style={{ marginTop: 14 }}
      >
        {pending ? 'Sending…' : 'Send report'}
      </button>
      <LiveError error={error} />
      <p className="hint">
        Reports are anonymous to the host. We keep your IP address only to spot abuse of
        this form.
      </p>
    </form>
  )
}
