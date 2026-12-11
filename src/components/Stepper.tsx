'use client'

// − n +. The buttons are aria-disabled, never disabled, at the ends and while
// busy: pressing + up to the max would otherwise disable the very button that
// holds focus and drop it to <body>. Each click checks the same condition.
// `labelledBy` names the group ("Bringing anyone?"), so "Fewer"/"More" are read
// in context.
export function Stepper({
  value,
  min,
  max,
  onChange,
  disabled = false,
  large = false,
  labelledBy,
}: {
  value: number
  min: number
  max: number
  onChange: (n: number) => void
  disabled?: boolean
  large?: boolean
  labelledBy?: string
}) {
  const atMin = disabled || value <= min
  const atMax = disabled || value >= max
  return (
    <span className={`stepper${large ? ' stepper--lg' : ''}`} role="group" aria-labelledby={labelledBy}>
      <button
        type="button"
        className="stepper__btn"
        aria-label="Fewer"
        aria-disabled={atMin || undefined}
        onClick={() => {
          if (!atMin) onChange(Math.max(min, value - 1))
        }}
      >
        −
      </button>
      <span className="stepper__count" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        className="stepper__btn"
        aria-label="More"
        aria-disabled={atMax || undefined}
        onClick={() => {
          if (!atMax) onChange(Math.min(max, value + 1))
        }}
      >
        +
      </button>
    </span>
  )
}
