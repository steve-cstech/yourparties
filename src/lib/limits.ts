// Caps shared by the server (zod schemas + the DB CHECKs) and the browser UI.
//
// Deliberately zod-free and dependency-free: a client component can import a limit
// to render a `maxLength` or a hint without dragging the validation library into its
// bundle. Anything only the server needs (the zod schemas themselves) stays in
// src/lib/validation.ts.

/** Mirrors the DB CHECK on `announcements.body` in 0012_guest_experience.sql. */
export const ANNOUNCEMENT_MAX_CHARS = 400

/**
 * Per-party announcement cap, like MAX_ITEMS_PER_PARTY: a public no-login page's host
 * surface shouldn't be able to grow an unbounded feed (or an unbounded re-render).
 */
export const MAX_ANNOUNCEMENTS_PER_PARTY = 20

/**
 * Upload size cap for cover and photo-wall images, enforced by validateCoverFile on
 * the server and aimed at by shrinkForUpload in the browser. Vercel refuses any
 * function request body over 4.5 MB (Server Actions included) with a raw 413, so
 * the cap sits below that with room for the rest of the FormData.
 */
export const UPLOAD_MAX_BYTES = 4 * 1024 * 1024

/** UPLOAD_MAX_BYTES as people read it ("4 MB"), for every message that names the cap. */
export const UPLOAD_MAX_LABEL = `${UPLOAD_MAX_BYTES / (1024 * 1024)} MB`

/** Image types accepted for cover and photo-wall uploads (validateCoverFile, shrinkForUpload). */
export const UPLOAD_MIME_ALLOW = ['image/jpeg', 'image/png', 'image/webp'] as const

/** Long-edge cap for stored images: prepareUpload's resize and the browser's shrink. */
export const IMAGE_MAX_EDGE = 2400

/**
 * Decompression-bomb guard: the most pixels (width x height) the server will decode
 * (prepareUpload, src/lib/image.ts). The browser's shrinkForUpload re-encodes
 * anything over it, so a small file of an enormous canvas isn't sent only to be refused.
 */
export const MAX_INPUT_PIXELS = 40_000_000

// ---- "Find the date" (0041_date_vote.sql) ----

/** How many dates a host can offer guests to vote on: at least two, at most six. */
export const MIN_DATE_OPTIONS = 2
export const MAX_DATE_OPTIONS = 6

/**
 * Distinct guests who may vote on one party's date. Capped so every page sees every
 * vote (six options × 150 voters stays under PostgREST's 1,000-row read) and so the
 * totals guests see are always complete.
 */
export const MAX_DATE_VOTERS_PER_PARTY = 150

/** New voters one address may add to one party per day (an office shares a Wi-Fi). */
export const MAX_NEW_DATE_VOTERS_PER_IP_PER_PARTY = 50
