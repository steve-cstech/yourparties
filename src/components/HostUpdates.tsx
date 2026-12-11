import { formatWhen } from '@/lib/datetime'
import type { AnnouncementView } from '@/lib/types'
import { avatarStyle, initialOf } from './avatar'

// The host's pinned update(s) above the board: the newest always visible, the
// rest behind a native <details>, so a chatty host can't push the board below
// the fold and the strip ships no client JS.
// No heading — the avatar + name read as "who posted", not another section.
export function HostUpdates({
  hostName,
  updates,
  timeZone,
}: {
  hostName: string
  updates: AnnouncementView[]
  // The party's zone: the posting time reads as the host's own clock does.
  timeZone?: string | null
}) {
  if (updates.length === 0) return null
  const [first, ...rest] = updates
  const initial = initialOf(hostName)
  const tint = avatarStyle(hostName)
  const row = (u: AnnouncementView) => (
    <div key={u.id} className="host-updates__row">
      <span className="avatar host-updates__avatar" style={tint} aria-hidden>
        {initial}
      </span>
      <div>
        <p className="host-updates__meta">
          <strong>{hostName}</strong> · {formatWhen(u.created_at, timeZone)}
        </p>
        <p className="announce__body">{u.body}</p>
      </div>
    </div>
  )
  return (
    <section className="card host-updates" aria-label="Updates from the host">
      {row(first)}
      {rest.length > 0 && (
        <details className="host-updates__toggle">
          <summary>
            <span className="host-updates__count">
              {rest.length} earlier update{rest.length === 1 ? '' : 's'}
            </span>
            <span className="host-updates__less">Show less</span>
          </summary>
          <div className="host-updates__rest">{rest.map(row)}</div>
        </details>
      )}
    </section>
  )
}
