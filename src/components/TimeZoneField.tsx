'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { DEFAULT_TZ, zoneLabel } from '@/lib/datetime'
import { zoneGroups } from '@/lib/time-zones'

// "Times are in Madrid time · Change". Under a date field, so the host sees which
// clock the time they type is on. "Change" swaps itself for a grouped select (focus
// goes to it, so it never drops to <body>). The parent owns the zone and posts it.
// `deviceZone` is always offered, even when it isn't on the curated list.
export function TimeZoneField({
  zone,
  onChange,
  deviceZone,
  className,
}: {
  zone: string
  onChange: (zone: string) => void
  deviceZone?: string | null
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const selectRef = useRef<HTMLSelectElement>(null)
  const id = useId()
  useEffect(() => {
    if (open) selectRef.current?.focus()
  }, [open])
  const groups = zoneGroups(zone, deviceZone)
  return (
    <p className={`hint zone-field${className ? ` ${className}` : ''}`}>
      {open ? (
        <>
          <label htmlFor={id}>Times are in</label>{' '}
          <select
            id={id}
            ref={selectRef}
            className="input zone-field__select"
            value={zone}
            onChange={(e) => onChange(e.target.value || DEFAULT_TZ)}
          >
            {groups.map((g) => (
              <optgroup key={g.region} label={g.region}>
                {g.zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.city}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </>
      ) : (
        <>
          {`Times are in ${zoneLabel(zone)} · `}
          <button type="button" className="link-btn" onClick={() => setOpen(true)}>
            Change
          </button>
        </>
      )}
    </p>
  )
}
