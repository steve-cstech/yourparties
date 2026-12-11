'use client'

import { recordCalendarAdded } from '@/actions/track'

// "Add to calendar" — a plain download link to the .ics route (works with no JS),
// with a best-effort funnel write on click. Telemetry never blocks the download.
// variant="link" renders the inline text link used in the invite's date fact:
// same route, same telemetry — just not a button.
export function AddToCalendar({ slug, variant = 'button' }: { slug: string; variant?: 'button' | 'link' }) {
  const href = `/p/${slug}/calendar.ics`
  const log = () => {
    void recordCalendarAdded(slug)
  }
  if (variant === 'link') {
    return (
      <a className="cal-link" href={href} onClick={log}>
        Add to calendar
      </a>
    )
  }
  return (
    <a className="btn btn-ghost btn-block" href={href} onClick={log}>
      <span aria-hidden="true">📅</span> Add to calendar
    </a>
  )
}
