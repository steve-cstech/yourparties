'use client'

import { useState, useTransition } from 'react'
import { removeReportedPhoto, resolveReportAction, takeDownParty } from '@/actions/admin'
import { orOffline } from '@/lib/offline'
import type { ReportRow } from '@/lib/reports'
import { photoImgProps } from '@/lib/image-variants'

interface Props {
  reports: ReportRow[]
  // Open-report count per party_id, so a party reported many times stands out.
  counts: Record<string, number>
  // Party id -> the party still exists (a report can outlive a takedown).
  liveParties: Record<string, boolean>
  // Photo id -> url, for reported photos still on a wall.
  livePhotos: Record<string, string>
}

const REASON_LABEL: Record<string, string> = {
  spam: 'Spam or a scam',
  harassment: 'Bullying or harassment',
  safety: 'Unsafe or illegal',
  other: 'Something else',
}

// The review queue. Every action here is re-authorised server-side (src/actions/admin.ts)
// — this component only decides what to show.
export function AdminReports({ reports, counts, liveParties, livePhotos }: Props) {
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<string | null>(null)
  const [confirmFor, setConfirmFor] = useState<string | null>(null)
  const [confirmText, setConfirmText] = useState('')

  const run = (action: (fd: FormData) => Promise<{ ok: boolean; error?: string }>, fd: FormData, ok: string) => {
    setMsg(null)
    start(async () => {
      const res = await orOffline(action(fd))
      setMsg(res.ok ? ok : (res.error ?? 'Something went wrong'))
      if (res.ok) {
        setConfirmFor(null)
        setConfirmText('')
      }
    })
  }

  if (reports.length === 0) {
    return <p className="ok" style={{ marginTop: 0 }}>Nothing open. ✓</p>
  }

  return (
    <>
      {msg && <p className="ok" role="status">{msg}</p>}
      <ul className="report-list">
        {reports.map((r) => {
          const reportCount = r.party_id ? (counts[r.party_id] ?? 0) : 0
          const live = r.party_id ? liveParties[r.party_id] : false
          const photoUrl = r.photo_id ? livePhotos[r.photo_id] : undefined
          // Set only while the reported photo is still on a wall.
          const removablePhotoId = photoUrl ? r.photo_id : null
          return (
            <li key={r.id} className="report-item">
              <div className="report-item__head">
                <div>
                  <p className="report-item__title">
                    {r.party_title}{' '}
                    <span className="muted">/{r.party_slug}</span>
                  </p>
                  <p className="report-item__meta">
                    {r.photo_id && <strong>Photo · </strong>}
                    {REASON_LABEL[r.reason] ?? r.reason}
                    {reportCount > 1 && <strong> · {reportCount} open reports</strong>}
                    {!live && <span className="muted"> · party deleted</span>}
                    {live && r.photo_id && !photoUrl && <span className="muted"> · photo already removed</span>}
                  </p>
                </div>
                <time className="report-item__when">{r.created_at.slice(0, 16).replace('T', ' ')}</time>
              </div>

              {photoUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  className="report-photo"
                  {...photoImgProps(photoUrl, 'report')}
                  alt="Reported photo"
                  loading="lazy"
                  decoding="async"
                  style={{ marginTop: 10 }}
                />
              )}

              {r.detail && <p className="report-item__detail">{r.detail}</p>}

              <div className="row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    const fd = new FormData()
                    fd.set('report_id', r.id)
                    fd.set('status', 'dismissed')
                    run(resolveReportAction, fd, 'Report dismissed ✓')
                  }}
                >
                  Dismiss
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    const fd = new FormData()
                    fd.set('report_id', r.id)
                    fd.set('status', 'actioned')
                    run(resolveReportAction, fd, 'Marked as actioned ✓')
                  }}
                >
                  Mark actioned
                </button>
                {live && (
                  <a className="btn btn-ghost btn-sm" href={`/p/${r.party_slug}`} target="_blank" rel="noopener">
                    View party
                  </a>
                )}
                {removablePhotoId && (
                  <button
                    className="btn btn-danger btn-sm"
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      // One object, and the report keeps the audit trail — a plain
                      // confirm, not the typed DELETE a whole-party takedown needs.
                      if (!window.confirm('Remove this photo from the wall permanently?')) return
                      const fd = new FormData()
                      fd.set('photo_id', removablePhotoId)
                      run(removeReportedPhoto, fd, 'Photo removed ✓')
                    }}
                  >
                    Remove photo
                  </button>
                )}
                {live && r.party_id && (
                  <button
                    className="btn btn-danger btn-sm"
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      // Reset the confirm text whenever the target changes (or the
                      // panel closes): one shared input serving every party's panel
                      // must not carry a DELETE typed for a different party.
                      setConfirmFor(confirmFor === r.party_id ? null : r.party_id)
                      setConfirmText('')
                    }}
                  >
                    Take down
                  </button>
                )}
              </div>

              {confirmFor === r.party_id && r.party_id && (
                <div className="report-item__takedown">
                  <p className="muted" style={{ marginTop: 0 }}>
                    Permanently deletes the party and every RSVP, claim, song, photo and the cover
                    image. Type{' '}
                    <strong>DELETE</strong> to confirm.
                  </p>
                  <input
                    className="input"
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder="DELETE"
                    aria-label="Type DELETE to confirm"
                  />
                  <button
                    className="btn btn-danger btn-block"
                    type="button"
                    disabled={pending || confirmText !== 'DELETE'}
                    style={{ marginTop: 10 }}
                    onClick={() => {
                      const fd = new FormData()
                      fd.set('party_id', r.party_id as string)
                      fd.set('confirm', confirmText)
                      run(takeDownParty, fd, 'Party taken down ✓')
                    }}
                  >
                    Take down permanently
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}
