// A short-lived copy of what a host typed on /create, so a server refusal
// (/create?error=invalid | rate | captcha | dates) doesn't wipe it: React resets a form
// after its action, and the redirect back lands on a fresh form.
//
// Pure and client-safe (no I/O, no storage calls: the component owns sessionStorage),
// so the rules are testable without a DOM. The stash is the host's OWN typing on their
// own device, in one sessionStorage key that the form reads once and deletes, that the
// next plain visit to /create deletes, that the success page deletes, and that is
// ignored after STASH_MAX_AGE_MS anyway. Only the fields named below go in: never the
// hidden inputs (from, via, ref, time_zone is the exception: it is a visible choice),
// the Turnstile token, the pass-on tick box, or anything about other people.
//
// Whatever is read back is untrusted (another script on the origin, or an old
// version, could have written it): only known keys, only strings, every value cut to
// its field's own limit, the template and zone checked against what the form offers.

import { normalizeTimeZone } from './datetime'
import { MAX_DATE_OPTIONS } from './limits'
import { TEMPLATE_ORDER } from './templates'

export const STASH_KEY = 'yp_create_stash'
/** A stash older than this is ignored: a refusal comes back at once. */
export const STASH_MAX_AGE_MS = 10 * 60 * 1000
/** A stored value longer than this is thrown away unread. */
const RAW_MAX_CHARS = 4000
const DATE_ROW_MAX = 40

/** Field -> longest value kept (the form's own maxLength; starts_at and headcount as validation.ts). */
const TEXT_LIMITS = {
  title: 120,
  host_name: 60,
  starts_at: DATE_ROW_MAX,
  location_text: 200,
  headcount_est: 10,
  vibe: 200,
} as const

type TextField = keyof typeof TEXT_LIMITS
const TEXT_FIELDS = Object.keys(TEXT_LIMITS) as TextField[]

export interface CreateFormStash {
  title?: string
  host_name?: string
  starts_at?: string
  location_text?: string
  headcount_est?: string
  vibe?: string
  template_key?: string
  time_zone?: string
  /** "Not sure when? Let guests vote" was ticked. */
  voting?: boolean
  /** The filled date rows, only with `voting`. */
  dates?: string[]
}

const cut = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v.slice(0, max) : undefined

function isEmpty(s: CreateFormStash): boolean {
  return Object.keys(s).length === 0
}

/** What to keep from a form about to post (`form` is the FormData, `state` the controlled parts). */
export function buildStash(
  form: { get(name: string): unknown },
  state: { voting: boolean; dates: string[] },
): CreateFormStash | null {
  const out: CreateFormStash = {}
  for (const f of TEXT_FIELDS) {
    const v = cut(form.get(f), TEXT_LIMITS[f])
    if (v !== undefined) out[f] = v
  }
  const template = form.get('template_key')
  if (typeof template === 'string' && (TEMPLATE_ORDER as string[]).includes(template)) out.template_key = template
  const zone = normalizeTimeZone(typeof form.get('time_zone') === 'string' ? (form.get('time_zone') as string) : null)
  if (zone && Object.keys(out).length > 0) out.time_zone = zone
  if (state.voting) {
    const rows = state.dates.map((d) => cut(d, DATE_ROW_MAX)).filter((d): d is string => d !== undefined)
    if (rows.length > 0) {
      out.voting = true
      out.dates = rows.slice(0, MAX_DATE_OPTIONS)
    }
  }
  // Only a zone (or a template the host never touched) is not worth keeping.
  const meaningful = TEXT_FIELDS.some((f) => out[f] !== undefined) || out.dates !== undefined
  return meaningful ? out : null
}

export function serialiseStash(stash: CreateFormStash, now: number): string {
  return JSON.stringify({ t: now, v: stash })
}

/** A stash read back from storage, or null for anything missing, stale, malformed or empty. */
export function parseStash(raw: string | null, now: number): CreateFormStash | null {
  if (typeof raw !== 'string' || raw === '' || raw.length > RAW_MAX_CHARS) return null
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const { t, v } = data as { t?: unknown; v?: unknown }
  if (typeof t !== 'number' || !Number.isFinite(t)) return null
  if (t > now || now - t > STASH_MAX_AGE_MS) return null
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null
  const src = v as Record<string, unknown>
  // Own keys only: a `__proto__` entry from JSON.parse is never read as a field.
  const own = (k: string) => (Object.prototype.hasOwnProperty.call(src, k) ? src[k] : undefined)

  const out: CreateFormStash = {}
  for (const f of TEXT_FIELDS) {
    const val = cut(own(f), TEXT_LIMITS[f])
    if (val !== undefined) out[f] = val
  }
  const template = own('template_key')
  if (typeof template === 'string' && (TEMPLATE_ORDER as string[]).includes(template)) out.template_key = template
  const zoneRaw = own('time_zone')
  const zone = normalizeTimeZone(typeof zoneRaw === 'string' ? zoneRaw : null)
  if (zone) out.time_zone = zone
  const dates = own('dates')
  if (own('voting') === true && Array.isArray(dates)) {
    const rows = dates.map((d) => cut(d, DATE_ROW_MAX)).filter((d): d is string => d !== undefined)
    if (rows.length > 0) {
      out.voting = true
      out.dates = rows.slice(0, MAX_DATE_OPTIONS)
    }
  }
  return isEmpty(out) || !(TEXT_FIELDS.some((f) => out[f] !== undefined) || out.dates !== undefined) ? null : out
}
