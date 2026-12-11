'use client'

import { useEffect, useState } from 'react'
import { DEFAULT_TZ, zoneLabel, zoneOffsetMs } from '@/lib/datetime'

// "Times are Madrid time: that's Sun 8 Mar, 06:00 where you are".
//
// The one place the viewer's own clock is read. Everything else on the page is a string
// the server made in the party's zone (see src/lib/datetime.ts), and this renders
// NOTHING until the page has loaded, so the server HTML and the first client render are
// identical (no hydration mismatch) and the note only appears for a viewer whose clock
// really differs at that moment. A viewer in the party's own zone sees nothing.

const here = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

function hoursLabel(diffMs: number): string {
  const h = Math.abs(diffMs) / 3_600_000
  const whole = Math.floor(h)
  if (h === 0.5) return 'half an hour'
  const text = h === whole ? String(whole) : h - whole === 0.5 ? `${whole}½` : h.toFixed(2).replace(/0+$/, '')
  return `${text} ${h === 1 ? 'hour' : 'hours'}`
}

export function YourTimeNote({
  startsAt,
  timeZone,
  variant = 'when',
  className,
}: {
  startsAt: string
  timeZone: string | null | undefined
  // 'when': the converted time of this one moment. 'vote': one note above a list of
  // dates, saying how far apart the two clocks are instead of converting each row.
  variant?: 'when' | 'vote'
  className?: string
}) {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    const t = new Date(startsAt).getTime()
    if (Number.isNaN(t)) return
    const zone = timeZone || DEFAULT_TZ
    let partyOffset: number
    try {
      partyOffset = zoneOffsetMs(t, zone)
    } catch {
      // A zone this browser doesn't know (newer than its tzdata): no note, never a crash.
      return
    }
    const viewerOffset = -new Date(t).getTimezoneOffset() * 60_000
    if (partyOffset === viewerOffset) {
      setText(null)
      return
    }
    const label = zoneLabel(zone)
    if (variant === 'vote') {
      const diff = viewerOffset - partyOffset
      setText(`Times are ${label}. Your clock is ${hoursLabel(diff)} ${diff > 0 ? 'ahead' : 'behind'}.`)
    } else {
      setText(`Times are ${label}: that’s ${here.format(new Date(t))} where you are`)
    }
  }, [startsAt, timeZone, variant])
  if (!text) return null
  return <span className={className ?? 'invite__yourtime'}>{text}</span>
}
