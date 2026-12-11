import 'server-only'
import { reportError } from './monitoring'

// A write or lookup that failed for a reason the user can't fix (the database,
// storage). The detail goes to monitoring and never into the result: every door
// shows the user `message`, so database or storage text can't reach a page or the
// app. Throttled per area and op, since an outage would otherwise report on every
// request. Typed as the failure shape alone, so every result union accepts it.
export function failedWrite(area: string, op: string, err: unknown, message: string): { ok: false; error: string } {
  reportError(area, `${op} failed`, { err, throttle: `${area}:${op}` })
  return { ok: false, error: message }
}
