import { normalizeSource } from './host-source'
import { z } from 'zod'
import { ANNOUNCEMENT_MAX_CHARS, UPLOAD_MAX_BYTES, UPLOAD_MAX_LABEL, UPLOAD_MIME_ALLOW } from './limits'
import { ITEM_ICON_KEYS } from './item-icons'
import { normalizeTimeZone, partyStartToUtc } from './datetime'
import { FRIENDLY_MESSAGE, isFriendly } from './content-filter'
import { DIETARY_KEYS, parseDietaryField } from './dietary'
import { parseDateOptions } from './date-vote'

// Mirror of the DB CHECK in 0012_guest_experience.sql (and TEMPLATE_ORDER in
// src/lib/templates.ts, which a unit test keeps in sync).
export const TEMPLATE_KEYS = [
  'bbq',
  'birthday',
  'bring_a_dish',
  'house_party',
  'dinner_party',
  'games_night',
  'kids_party',
  'leaving_do',
  'hen_stag',
  'christmas_do',
  'bonfire_night',
  'custom',
] as const

// Text — typed into a form or arriving as JSON (the assistant API) —
// can hold characters Postgres can't store: NUL (22P05), or a lone UTF-16 surrogate,
// which makes PostgREST refuse the whole insert. Refused here, with a readable
// message, rather than as a failed insert that a caller would only notice as a
// missing bring-list or a raw database error.
const storable = (s: string) => s.isWellFormed() && !s.includes('\u0000')
const UNSTORABLE = 'Contains a character that can’t be stored (a NUL or an unpaired surrogate)'

// Every stored free-text field is built from these two, so storability is a
// property of the primitive rather than a decoration each field has to remember.
const text = (max: number, missing?: string) => z.string(missing ? { error: (iss) => (iss.input === undefined ? missing : undefined) } : undefined).trim().max(max).refine(storable, UNSTORABLE)
const requiredText = (max: number, message?: string) => text(max, message).min(1, message)

// The app shows these messages as they are, so a bad number says what to do.
const HEADCOUNT_MSG = 'Enter the headcount as a whole number'
const headcountField = z.coerce.number({ error: HEADCOUNT_MSG }).int(HEADCOUNT_MSG).min(0, HEADCOUNT_MSG).max(1_000_000, HEADCOUNT_MSG).optional()

const QTY_MSG = 'Enter how many are needed'
const qtyField = z.coerce.number({ error: QTY_MSG }).int(QTY_MSG).min(0, QTY_MSG).max(1_000_000, QTY_MSG)

// "One for every N guests" (items.per_guests, 1..1000 — the CHECK in 0039_enough.sql).
const RULE_MSG = 'Enter the rule as a number of guests, from 1 to 1000'
const perGuestsField = z.coerce.number({ error: RULE_MSG }).int(RULE_MSG).min(1, RULE_MSG).max(1000, RULE_MSG)

// The guest-text filter (content-filter.ts) for guest names, chained after trim/max/storable so those messages still win.
const friendly = <T extends z.ZodType<string>>(schema: T) => schema.refine(isFriendly, FRIENDLY_MESSAGE)

const nameField = friendly(requiredText(60, 'Please add your name'))
// The same rule for a name read back from the guest's own yp_name cookie, which they
// can set to anything: getGuestName drops a value that fails it.
export const guestNameInput = nameField
const titleField = requiredText(120, 'Give your party a title')
const slugField = z.string().trim().min(1).max(40)
const optionalText = (max: number) => text(max).optional()
const emailField = z.string().trim().email('Enter a valid email').max(200)

// The party's time zone, as the device reports it (Intl's resolvedOptions().timeZone) or
// the host picks it. Never a reason to refuse a party: a name that isn't a real zone
// reads as absent, and absent means Europe/London (the pre-zone behaviour). Typed times
// (starts_at, date_options) are read in this zone.
const timeZoneField = text(64)
  .optional()
  .transform((s) => (s === undefined ? undefined : (normalizeTimeZone(s) ?? undefined)))

const createPartyBase = z.object({
  title: titleField,
  starts_at: optionalText(40),
  time_zone: timeZoneField,
  location_text: optionalText(200),
  headcount_est: headcountField,
  vibe: optionalText(200),
  template_key: z.enum(TEMPLATE_KEYS),
  from: optionalText(40),
  // Set by the host-again email's link. It only ever WITHHOLDS attribution (a host
  // on a new device has neither the host cookie nor a session), so a forged value
  // can make the measured rate lower, never higher.
  // via=pass_on is a guest picking up a party its host passed on ("Your turn next").
  // It is honoured only while passOnHonoured says so (parties.ts), else read as absent,
  // and never changes who is credited.
  via: z.enum(['host_again', 'pass_on']).optional(),
  // Where the host came from (host-source.ts): a campaign tag or the referring site.
  // Measurement only, so anything malformed reads as absent, never a refusal.
  ref: z.unknown().optional().transform((v) => normalizeSource(typeof v === 'string' ? v : null) ?? undefined),
  // A pass-on pickup's own fields: the new host's name (shown to guests, like Party
  // details' host_name) and the tick box agreeing that the old party's page may link
  // here. A checkbox posts 'on' (or 'true') when ticked and nothing when not.
  host_name: optionalText(60),
  show_on_previous: z
    .enum(['on', 'true', 'false'])
    .optional()
    .transform((v) => v === 'on' || v === 'true'),
  // "Find the date": two to six dates for guests to vote on, one comma-joined field
  // (parseDateOptions). When given, the party starts with no date and starts_at is
  // ignored. Kept as the raw text here: the list is read in the form's own time_zone,
  // which a single field can't see, so checkDateOptions (below) validates it with the
  // zone and dateOptionInstants turns it into UTC instants for insertParty.
  date_options: text(400).optional(),
})

type DateOptionsInput = { date_options?: string; time_zone?: string }

/** A bad list of dates to vote on is invalid input, with its own message, on the `date_options` field. */
function checkDateOptions(v: DateOptionsInput, ctx: z.RefinementCtx) {
  if (v.date_options === undefined) return
  const parsed = parseDateOptions(v.date_options, v.time_zone)
  if (!parsed.ok) ctx.addIssue({ code: 'custom', message: parsed.error, path: ['date_options'] })
}

/** The checked list as UTC instants, earliest first (undefined when none was given). */
export function dateOptionInstants(v: DateOptionsInput): string[] | undefined {
  if (v.date_options === undefined) return undefined
  const parsed = parseDateOptions(v.date_options, v.time_zone)
  return parsed.ok ? parsed.startsAt : undefined
}

export const createPartyInput = createPartyBase.superRefine(checkDateOptions)

const claimQtyField = z.coerce.number().int().min(1).max(10_000)

export const claimInput = z.object({
  slug: slugField,
  item_id: z.string().uuid(),
  qty: claimQtyField,
  guest_name: nameField,
})

export const unclaimInput = z.object({
  slug: slugField,
  claim_id: z.string().uuid(),
})

// Changing the quantity of a claim the guest already holds (the board's edit
// row). No guest_name: the row keeps the name it was claimed under.
export const updateClaimInput = z.object({
  slug: slugField,
  claim_id: z.string().uuid(),
  qty: claimQtyField,
})

const DIETARY_MSG = 'Choose food needs from the list.'

export const rsvpInput = z.object({
  slug: slugField,
  status: z.enum(['yes', 'no', 'maybe']),
  party_size: z.coerce.number().int().min(0).max(100),
  guest_name: nameField,
  // Optional reminder email. formObject maps '' -> undefined, so a blank field is
  // simply absent (never stored). Validated + length-capped; never exposed to any
  // client view-model (see loadGuestData mappers).
  reminder_email: emailField.optional(),
  // Optional food needs, host-only: one comma-joined field of DIETARY_KEYS (a form
  // keeps only the last of a repeated key). Absent keeps what's stored, 'none'
  // clears it, an unknown key is refused rather than dropped (parseDietaryField).
  dietary: z
    .string()
    .transform((v, ctx) => {
      const parsed = parseDietaryField(v)
      if (parsed === null) {
        ctx.addIssue({ code: 'custom', message: DIETARY_MSG })
        return z.NEVER
      }
      return parsed
    })
    .optional(),
})

// Host sign-in / "save this party to your email". slug + host_token are present
// only when saving a specific party, and are then both required.
export const hostSignInInput = z
  .object({
    email: emailField,
    slug: slugField.optional(),
    host_token: z.string().trim().min(1).max(100).optional(),
  })
  .refine((v) => Boolean(v.slug) === Boolean(v.host_token), { message: 'Invalid input' })

// Sign out; `then: 'signin'` sends the user straight back to /signin (the
// "Sign in again" button on /account/delete). Anything else goes home.
export const signOutInput = z.object({ then: z.literal('signin').optional() })

// Account deletion needs the typed DELETE, exactly (formObject trims it).
export const deleteAccountInput = z.object({ confirm: z.literal('DELETE') })

export const songInput = z.object({
  slug: slugField,
  // Not filtered: real song titles carry words the filter refuses.
  title: requiredText(200),
  artist: optionalText(200),
  guest_name: nameField,
})

// A guest's votes on the offered dates: the option ids ticked, one comma-joined
// field (empty = withdraw every vote). The ids and the name are checked in the action
// (setDateVotes), since a name is needed only to vote.
export const dateVotesInput = z.object({
  slug: slugField,
  option_ids: z.string().max(400).optional(),
  guest_name: z.string().optional(),
})

export const deleteSongInput = z.object({
  slug: slugField,
  song_id: z.string().uuid(),
})

export const deletePhotoInput = z.object({
  slug: slugField,
  photo_id: z.string().uuid(),
})

// Photo wall upload. The File is validated separately (validateCoverFile); this
// bounds the optional caption name to the same 60-char nameField as everywhere else.
export const photoInput = z.object({
  slug: slugField,
  guest_name: nameField.optional(),
})

export const hostEditInput = z.object({
  title: titleField,
  host_name: optionalText(60),
  starts_at: optionalText(40),
  // Posted only when the host changed the zone; absent keeps the saved one. The typed
  // time is kept and the real moment moves ("it's 8pm in Barcelona").
  time_zone: timeZoneField,
  location_text: optionalText(200),
  headcount_est: headcountField,
  vibe: optionalText(200),
})

export const hostAddItemInput = z.object({
  name: requiredText(120, 'Name the item'),
  qty_needed: qtyField,
  // Optional: the host's rule, "one for every N guests". Blank = no rule.
  per_guests: perGuestsField.optional(),
  // Optional: a blank hidden field arrives as `undefined` (see formObject), which
  // means "guess the icon from the name" (src/lib/item-icons.ts). The key set must
  // equal the items.icon CHECK in 0019_item_icon.sql.
  icon: z.enum(ITEM_ICON_KEYS).optional(),
})

// The host renaming a claim: the same name rules as the guest's own claim (the
// 60-char cap and storability ride in nameField). The op maps a missing or blank
// field to "Pick a claim and a name" before this runs.
export const hostReassignClaimInput = z.object({
  claim_id: z.string().uuid('Invalid input'),
  guest_name: requiredText(60, 'Pick a claim and a name'),
})

// Pin an icon on an existing item; a blank/absent icon puts it back to the
// name-based guess. `formObject` turns '' into undefined, so this has to be
// optional (not nullable) to make the clear path reachable from FormData.
// The host edits an item's amount. `per_guests` absent leaves the rule as it is, a
// number sets it, and 'none' clears it (a blank field arrives as absent, so clearing
// needs a word of its own). The amount is floored at what guests have claimed by
// the set_item_qty RPC, not here.
export const hostSetItemQtyInput = z.object({
  item_id: z.string().uuid(),
  qty_needed: qtyField,
  per_guests: z
    .union([z.literal('none').transform(() => null), perGuestsField], { error: RULE_MSG })
    .optional(),
})

// "Add to list" from the host's food-needs summary: which need (DIETARY_KEYS). The
// item's name and amount are worked out on the server, never sent.
export const hostAddFoodItemInput = z.object({
  need: z.enum(DIETARY_KEYS, { error: 'Invalid input' }),
})

export const hostSetItemIconInput = z.object({
  item_id: z.string().uuid(),
  icon: z.enum(ITEM_ICON_KEYS).optional(),
})

// ---- per-party content caps (anti-griefing for a public, no-login page) ----
export const MAX_ITEMS_PER_PARTY = 100
export const MAX_SONGS_PER_PARTY = 300
// Replies per party. Well above any real guest list, and under the 1,000 rows a single
// read returns, so loadGuestData and the host view always see every reply.
export const MAX_RSVPS_PER_PARTY = 500
// New replies one address may add to one party in a day. High enough for a whole
// office or venue on one Wi-Fi (or a mobile network's shared address) to reply; a
// script minting fresh identities still runs into it long before MAX_RSVPS_PER_PARTY.
export const MAX_NEW_RSVPS_PER_IP_PER_PARTY = 100

// ---- a given bring list and playlist (the assistant channel) ----
export const seedItemInput = z.object({
  name: requiredText(120),
  // Non-zero: remaining = qty_needed - SUM(claims.qty); a zero default is meaningless.
  qty_needed: z.coerce.number().int().min(1).max(1_000_000),
})

export const seedSongInput = z.object({
  title: requiredText(200),
  artist: optionalText(200),
})

// ---- POST /api/v1/parties and the MCP create_party tool (the assistant channel) ----
// Composed from the pieces above rather than reusing createPartyInput, which carries
// `from` and `via`. Strict: an unknown key is a 400 that names it, so a
// caller sending `from` or `via` (attribution an assistant must never claim) is told
// so instead of silently ignored. Optional fields also accept null, nested ones
// included, which assistants send for "not known"; the core stores null either way.
export const API_BODY_MAX_BYTES = 64 * 1024

export const STARTS_AT_FORMATS =
  'starts_at must be a date and time: ISO 8601 with an offset (2026-11-07T19:00:00Z, ' +
  '2026-11-07T19:00:00+01:00) or a local time without one (2026-11-07T19:00), read in ' +
  'time_zone (UK time if omitted). ' +
  'A date on its own is not accepted.'

// Never stored as a quiet null: a value that partyStartToUtc can't read is a 400. The
// wall-clock shape reads the same in every zone, so the check needs none; the real
// reading (in time_zone) happens after it.
const startsAtField = z
  .string()
  .trim()
  .max(40)
  .refine((s) => partyStartToUtc(s) !== null, STARTS_AT_FORMATS)
  .nullish()
  .describe('2026-11-07T19:00:00Z, or local time 2026-11-07T19:00 (read in time_zone, UK if omitted). Omit if unknown.')

export const apiCreatePartyInput = z.strictObject({
  title: titleField,
  template_key: z.enum(TEMPLATE_KEYS).describe("The starter bring-list. 'custom' starts empty."),
  starts_at: startsAtField,
  time_zone: text(64)
    .nullish()
    .transform((s) => (s ? (normalizeTimeZone(s) ?? undefined) : undefined))
    .describe(
      "IANA time zone the starts_at wall-clock time is in, e.g. Europe/Madrid. UK time (Europe/London) if omitted or not a real zone.",
    ),
  location_text: text(200).nullish(),
  host_name: text(60).nullish(),
  // Given and non-empty, the list replaces the template's.
  items: z.array(seedItemInput).max(MAX_ITEMS_PER_PARTY).nullish().describe(
    "What guests can bring, with how many are needed. Replaces the template's list.",
  ),
  songs: z
    .array(seedSongInput.extend({ artist: seedSongInput.shape.artist.unwrap().nullish() }))
    .max(MAX_SONGS_PER_PARTY)
    .nullish(),
})

export type ApiCreatePartyInput = z.infer<typeof apiCreatePartyInput>

// ---- The native app's API (/api/app/v1/*) ----
// Strict like the assistant channel: an unknown key is a 400 that names it. Every
// secret on the wire (verifier, challenge, code, nonce, emailed token) is 32 random
// bytes in base64url, so the shape is checked before anything reaches the database.
export const APP_BODY_MAX_BYTES = 16 * 1024
const appSecret = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Not a valid code')

export const appEmailRequestInput = z.strictObject({ email: emailField, challenge: appSecret })
export const appEmailConfirmInput = z.strictObject({ token: appSecret, verifier: appSecret })
export const appExchangeInput = z.strictObject({ code: appSecret, verifier: appSecret })
export const appAppleSignInInput = z.strictObject({
  identityToken: z.string().min(1).max(8192),
  authorizationCode: z.string().min(1).max(1024),
  nonce: appSecret,
  // expo-apple-authentication's fullName, present on the first sign-in only.
  fullName: z
    .object({ givenName: text(100).nullish(), familyName: text(100).nullish() })
    .nullish(),
})
export const appAttachInput = z.strictObject({ slug: slugField })
// `surface: 'pass_on'` marks the "Pass it on" message ("Your turn next"); absent is the
// ordinary host share, which is all older app builds send.
export const appShareInput = z.strictObject({
  channel: z.enum(['copy', 'whatsapp', 'share_sheet', 'qr']),
  surface: z.enum(['pass_on']).optional(),
})

// An Expo push token, as expo-notifications hands it to the app.
export const expoPushTokenField = z.string().max(200).regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/)
export const appDeviceInput = z.strictObject({ expo_push_token: expoPushTokenField, platform: z.enum(['ios', 'android']) })
export const appDeviceEnabledInput = z.strictObject({ expo_push_token: expoPushTokenField, enabled: z.boolean() })

export const appDeleteAccountInput = z.strictObject({ confirm: z.literal('DELETE') })

// A JSON body whose keys are a form's field names: strict (an unknown key is a 400
// naming it), every value a string like the FormData it stands in for, so the same
// zod schema that parses the web form parses the app's body after jsonFields.
export function appHostFields<K extends string>(keys: readonly K[]) {
  return z.strictObject(
    Object.fromEntries(keys.map((k) => [k, z.string().max(2000).optional()])) as Record<K, z.ZodOptional<z.ZodString>>,
  )
}

// formObject's job for a JSON body: trim, and '' means absent.
export function jsonFields(obj: Record<string, string | undefined>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, v === undefined || v.trim() === '' ? undefined : v.trim()]))
}

// The web create form's field names, minus `via` (the host-again email's link and the
// pass-on pickup; the app has neither door) and the pass-on fields that go with it.
// `date_options` ("Find the date") is optional: app builds from before it never send
// it and are unaffected.
export const APP_CREATE_KEYS = [
  'title',
  'template_key',
  'kind',
  'starts_at',
  'time_zone',
  'location_text',
  'headcount_est',
  'vibe',
  'from',
  'date_options',
] as const
// App builds from before Secret Santa was retired still send `kind`, and can send its
// template. Both are accepted so those builds keep working: `kind` is read by
// nothing, and the retired template starts an empty list.
export const appCreatePartyInput = createPartyBase
  .omit({ via: true, host_name: true, show_on_previous: true, ref: true })
  .extend({
    starts_at: startsAtField,
    template_key: z.preprocess((v) => (v === 'secret_santa' ? 'custom' : v), z.enum(TEMPLATE_KEYS)),
  })
  .superRefine(checkDateOptions)

// Field-by-field errors an assistant can read and act on. Never internal detail:
// these are zod's messages about the caller's own input.
export function readableIssues(error: z.ZodError): { field: string; message: string }[] {
  return error.issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message }))
}

// ---- Spotify export flash cookie (yp_spotify_result) ----
// Defensively parse the one-time result cookie: the callback writes it, but we
// re-validate on read (bounded skipped list, integer counts) so a tampered or
// oversized cookie can never blow up the host-page render.
export const spotifyResultCookie = z.object({
  ok: z.boolean(),
  addedCount: z.coerce.number().int().min(0).max(MAX_SONGS_PER_PARTY),
  skipped: z.array(z.string().max(400)).max(MAX_SONGS_PER_PARTY).default([]),
  error: z.string().max(200).optional(),
})

// ---- payment URL allowlist (https + known host only) ----
// The three UK personal-payment link schemes hosts actually use. Anything else is
// rejected, including lookalikes (see the tests): a mistyped or malicious link here
// would be shown to every guest as "the host's payment page".
export const PAYMENT_HOST_ALLOWLIST = ['monzo.me', 'paypal.me', 'www.paypal.me', 'revolut.me']

export const PAYMENT_LINK_HINT = 'https monzo.me, paypal.me or revolut.me links only'

export function validatePaymentUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, reason: 'empty' }
  let u: URL
  try {
    u = new URL(trimmed)
  } catch {
    return { ok: false, reason: 'not_a_url' }
  }
  if (u.protocol !== 'https:') return { ok: false, reason: 'must_be_https' }
  if (!PAYMENT_HOST_ALLOWLIST.includes(u.hostname.toLowerCase())) {
    return { ok: false, reason: 'host_not_allowed' }
  }
  return { ok: true, url: u.toString() }
}

// ---- chip-in total (host input, pounds -> pence) ----
/**
 * Parse a host-typed amount ("40", "40.50", "£40.50") into integer pence.
 *
 * '' means "clear it" (pence null). Anything unparseable is REJECTED rather than
 * coerced to 0 — silently storing £0 when the host typed £4O (letter O) would show
 * guests "£0 each". Bounded to £100,000, matching the DB CHECK in 0012.
 */
export function parsePoundsToPence(
  raw: string | undefined,
): { ok: true; pence: number | null } | { ok: false; reason: string } {
  const s = String(raw ?? '')
    .replace(/^£/, '')
    .trim()
  if (!s) return { ok: true, pence: null }
  const m = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(s)
  if (!m) return { ok: false, reason: 'not_a_number' }
  const total = Number(m[1]) * 100 + (m[2] ? Number(m[2].padEnd(2, '0')) : 0)
  if (total > 10_000_000) return { ok: false, reason: 'too_large' }
  return { ok: true, pence: total }
}

// One form saves both chip-in fields: the validated payment link and the total the
// per-person suggestion is derived from.
export const hostPaymentInput = z.object({
  payment_url: optionalText(300),
  cost_total: optionalText(20),
})

// ---- announcements (Phase 1B) ----
// The caps live in src/lib/limits.ts (zod-free) so the host UI can render them
// without importing this module; ANNOUNCEMENT_MAX_CHARS is used by the schema below
// and MAX_ANNOUNCEMENTS_PER_PARTY by the action's per-party guard.
export const announcementInput = z.object({
  slug: slugField,
  body: requiredText(ANNOUNCEMENT_MAX_CHARS, 'Write a short update'),
})

export const deleteAnnouncementInput = z.object({
  slug: slugField,
  announcement_id: z.string().uuid(),
})

// ---- reports + admin (Phase 1E) ----
// Mirror of the reports.reason / reports.status CHECKs in 0014_reports_admin.sql.
export const REPORT_REASON_KEYS = ['spam', 'harassment', 'safety', 'other'] as const
export const REPORT_STATUS_KEYS = ['open', 'actioned', 'dismissed'] as const

// A photo id from the client. Shape-checked BEFORE it reaches a query: a malformed
// value would otherwise make Postgres throw on the uuid cast (on the report page,
// instead of falling back to the party report).
export const photoIdParam = z.string().uuid()

export const reportInput = z.object({
  slug: slugField,
  reason: z.enum(REPORT_REASON_KEYS),
  detail: optionalText(1000),
  // A report about one photo on the wall (0017). Re-verified against the
  // slug-derived party in createReport — never trusted on its own.
  photo_id: photoIdParam.optional(),
})

// A host's report from the app (Milestone 4b): reportInput's fields, minus the
// slug, which comes from the URL.
export const appReportInput = z.strictObject({
  reason: z.enum(REPORT_REASON_KEYS),
  detail: optionalText(1000),
  photo_id: photoIdParam.optional(),
})

export const resolveReportInput = z.object({
  report_id: z.string().uuid(),
  status: z.enum(['actioned', 'dismissed']),
  note: optionalText(500),
})

// Typing DELETE is the confirm, matching the host's own delete-party flow. The note
// is the audit reason recorded against every report the takedown closes.
export const takeDownInput = z.object({
  party_id: z.string().uuid(),
  confirm: z.string().trim(),
  note: optionalText(500),
})

// Remove one reported photo. A single object with the report as its audit trail, so
// it takes a plain confirm in the UI rather than the typed DELETE.
export const removePhotoInput = z.object({
  photo_id: photoIdParam,
  note: optionalText(500),
})

// ---- cover-photo upload (host dashboard) ----
// The server-side backstop. The browser shrinks uploads below it first
// (src/lib/shrink-image.ts); see UPLOAD_MAX_BYTES for why it's 4 MB.
export const COVER_MAX_BYTES = UPLOAD_MAX_BYTES
export const COVER_MIME_ALLOW = UPLOAD_MIME_ALLOW

// Cheap pre-check on an uploaded image File: present, non-empty, within the size
// cap, and a declared type we accept. The declared type is the CLIENT's claim —
// prepareUpload (src/lib/image.ts) runs this, then decodes for real.
export function validateCoverFile(
  file: unknown,
): { ok: true; file: File } | { ok: false; error: string } {
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: 'Pick an image to upload.' }
  }
  if (file.size > COVER_MAX_BYTES) {
    return { ok: false, error: `Image is too large (max ${UPLOAD_MAX_LABEL}).` }
  }
  if (!COVER_MIME_ALLOW.includes(file.type as (typeof COVER_MIME_ALLOW)[number])) {
    return { ok: false, error: 'Use a JPEG, PNG, or WebP image.' }
  }
  return { ok: true, file }
}

// Convert a FormData into a plain object, mapping '' -> undefined so optional
// zod fields validate cleanly and required ones surface a proper error.
export function formObject(fd: FormData): Record<string, string | undefined> {
  const obj: Record<string, string | undefined> = {}
  // A Server Action's argument is whatever the caller serialised: anything but real
  // form data reads as an empty form (a validation message), never a throw.
  if (!(fd instanceof FormData)) return obj
  for (const [k, v] of fd.entries()) {
    if (typeof v === 'string') {
      const t = v.trim()
      obj[k] = t === '' ? undefined : t
    }
  }
  return obj
}
