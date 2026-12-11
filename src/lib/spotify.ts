import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { constantTimeEqual } from './parties'

// All Spotify OAuth / crypto / Web-API / matcher logic. `import 'server-only'` is
// the backstop against leaking SPOTIFY_CLIENT_SECRET into a client bundle. No OAuth
// tokens are ever persisted — each export is a fresh Authorization-Code redirect
// (see the plan's security notes).

// We create playlists private (see createPlaylist), so modify-private is always
// needed. modify-public is NOT dead scope: on re-sync we reuse the host's
// existing playlist, and if they've since flipped it to public in Spotify,
// addTracks against a public playlist requires modify-public. Both are load-bearing.
export const SPOTIFY_SCOPES = 'playlist-modify-public playlist-modify-private'

const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize'
const TOKEN_URL = 'https://accounts.spotify.com/api/token'
const API = 'https://api.spotify.com/v1'

// Short-lived signed CSRF cookie set at initiation, read once in the callback.
export const OAUTH_COOKIE = 'yp_spotify_oauth'
export const OAUTH_TTL_SECONDS = 600
// One-time flash cookie carrying the export result to the host page banner.
export const RESULT_COOKIE = 'yp_spotify_result'
// Cap how many skipped names ride in the flash cookie so it stays well under the
// ~4 KB cookie limit even for a pathological all-skipped 300-song playlist.
export const MAX_SKIPPED_IN_COOKIE = 40

// ---- env gate ----

export function spotifyEnabled(): boolean {
  return (
    !!process.env.SPOTIFY_CLIENT_ID &&
    !!process.env.SPOTIFY_CLIENT_SECRET &&
    !!process.env.SPOTIFY_REDIRECT_URI &&
    process.env.SPOTIFY_DISABLED !== '1'
  )
}

interface SpotifyConfig {
  clientId: string
  clientSecret: string
  redirectUri: string
}

export function spotifyConfig(): SpotifyConfig {
  const clientId = process.env.SPOTIFY_CLIENT_ID
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET
  // Single source of truth for redirect_uri — copied byte-for-byte into the
  // Spotify dashboard. NEVER derived from NEXT_PUBLIC_SITE_URL (a trailing-slash
  // or host mismatch trips Spotify's INVALID_REDIRECT_URI).
  const redirectUri = process.env.SPOTIFY_REDIRECT_URI
  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(
      'Missing SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET / SPOTIFY_REDIRECT_URI (server env). See .env.example.',
    )
  }
  return { clientId, clientSecret, redirectUri }
}

// ---- OAuth authorize URL ----

export function authorizeUrl(nonce: string): string {
  const { clientId, redirectUri } = spotifyConfig()
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: SPOTIFY_SCOPES,
    state: nonce,
    // After first consent Spotify returns immediately, making re-sync a fast
    // round-trip instead of a fresh consent screen each time.
    show_dialog: 'false',
  })
  return `${AUTHORIZE_URL}?${params.toString()}`
}

// ---- signed CSRF state cookie ({slug, hostToken, nonce, exp}) ----
// HMAC-SHA256 keyed by SPOTIFY_CLIENT_SECRET (conscious key-reuse: different
// algorithm, server-only, tiny blast radius — honors the minimal-secret ethos).

export interface OauthState {
  slug: string
  hostToken: string
  nonce: string
  exp: number // ms since epoch
}

function stateSignature(body: string): string {
  const { clientSecret } = spotifyConfig()
  return createHmac('sha256', clientSecret).update(body).digest('hex')
}

export function signState(payload: OauthState): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${body}.${stateSignature(body)}`
}

// Verify signature (constant-time), shape, and expiry. Returns the payload or
// null — the caller then separately checks query.state === payload.nonce.
export function verifyState(value: string, now = Date.now()): OauthState | null {
  const dot = value.lastIndexOf('.')
  if (dot <= 0) return null
  const body = value.slice(0, dot)
  const sig = value.slice(dot + 1)
  if (!constantTimeEqual(sig, stateSignature(body))) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  const p = parsed as Partial<OauthState> | null
  if (
    !p ||
    typeof p.slug !== 'string' ||
    typeof p.hostToken !== 'string' ||
    typeof p.nonce !== 'string' ||
    typeof p.exp !== 'number'
  ) {
    return null
  }
  if (p.exp < now) return null
  return { slug: p.slug, hostToken: p.hostToken, nonce: p.nonce, exp: p.exp }
}

// ---- track matcher (pure, unit-tested) ----

interface TrackQuery {
  title: string
  artist?: string | null
}
interface TrackCandidate {
  name: string
  artists: string[]
}

function baseNormalize(s: string): string {
  // Strip punctuation, collapse whitespace. Unicode-aware so accented titles
  // (e.g. "Rosalía") normalize consistently.
  return s
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeTitle(s: string): string {
  return baseNormalize(
    s
      .toLowerCase()
      .replace(/\([^)]*\)/g, ' ') // (feat. X), (Remastered 2011)
      .replace(/\[[^\]]*\]/g, ' ') // [Live]
      .replace(/\b(feat|ft)\.?\s.*$/i, ' '), // trailing "feat. X" / "ft X"
  )
}

function normalizeArtist(s: string): string {
  return baseNormalize(s.toLowerCase())
}

// Confident = exact normalized title match AND (no artist given OR an artist
// match/substring). Deliberately conservative: a near-miss is skipped and
// reported rather than silently added to the host's playlist.
export function isConfidentMatch(query: TrackQuery, candidate: TrackCandidate): boolean {
  const qTitle = normalizeTitle(query.title)
  const cTitle = normalizeTitle(candidate.name)
  if (!qTitle || !cTitle || qTitle !== cTitle) return false
  if (!query.artist || !query.artist.trim()) return true
  const qArtist = normalizeArtist(query.artist)
  if (!qArtist) return true
  return candidate.artists.some((a) => {
    const cA = normalizeArtist(a)
    return cA === qArtist || cA.includes(qArtist) || qArtist.includes(cA)
  })
}

// ---- bounded-concurrency map (pure, unit-tested) ----
// Order-preserving pool for up to MAX_SONGS_PER_PARTY searches without spraying
// hundreds of concurrent requests at Spotify.
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (true) {
      const i = next++
      if (i >= items.length) return
      results[i] = await fn(items[i], i)
    }
  })
  await Promise.all(workers)
  return results
}

// ---- Spotify Web API helpers (injectable fetch for testing) ----

type FetchLike = typeof fetch

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

export async function exchangeCodeForToken(code: string, f: FetchLike = fetch): Promise<string> {
  const { clientId, clientSecret, redirectUri } = spotifyConfig()
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
  const res = await f(TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    }).toString(),
  })
  if (!res.ok) throw new Error(`token exchange failed (${res.status})`)
  const json = (await res.json()) as { access_token?: string }
  if (!json.access_token) throw new Error('token exchange returned no access_token')
  // Refresh token deliberately discarded — no OAuth tokens are persisted.
  return json.access_token
}

function auth(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}` }
}

// Spotify Search parses `field:` filters and quoted phrases out of the query
// string. A song's own punctuation — a colon in "9 to 5: The Musical" or a stray
// quote — would otherwise inject a bogus filter and the search silently returns
// nothing (the song is then wrongly reported as skipped). Strip those characters
// before interpolating; the confident-match filter still guards precision.
export function sanitizeSearchTerm(s: string): string {
  return s
    .replace(/["“”:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Resolve one song to a Spotify track URI, or null if no confident match.
// Honors a single 429 Retry-After, then gives up (best-effort → skip).
export async function searchTrack(
  token: string,
  query: TrackQuery,
  f: FetchLike = fetch,
): Promise<string | null> {
  const title = sanitizeSearchTerm(query.title) || query.title
  const artist = query.artist ? sanitizeSearchTerm(query.artist) : ''
  const q = artist ? `track:${title} artist:${artist}` : title
  const url = `${API}/search?${new URLSearchParams({ q, type: 'track', limit: '5' }).toString()}`

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await f(url, { headers: auth(token) })
    if (res.status === 429) {
      if (attempt === 1) return null // already retried once → skip this song
      const retryAfter = Number(res.headers.get('retry-after') ?? '1')
      await sleep(Math.min(Math.max(retryAfter, 0), 10) * 1000)
      continue
    }
    if (!res.ok) return null // any other error → skip this song, don't fail the export
    const json = (await res.json()) as {
      tracks?: { items?: Array<{ uri: string; name: string; artists: Array<{ name: string }> }> }
    }
    const items = json.tracks?.items ?? []
    for (const t of items) {
      if (isConfidentMatch(query, { name: t.name, artists: t.artists.map((a) => a.name) })) {
        return t.uri
      }
    }
    return null
  }
  return null
}

// Spotify's Web API since February 2026 (every app was migrated by 9 March 2026):
// playlists are created at POST /me/playlists, and their entries are read at
// GET /playlists/{id}/items (keyed `item`; `track` is deprecated, 50 per page) and
// written at POST /playlists/{id}/items. The old /users/{id}/playlists and
// /playlists/{id}/tracks routes are gone, so no user-id lookup is needed any more.
export async function createPlaylist(
  token: string,
  name: string,
  f: FetchLike = fetch,
): Promise<{ id: string; url: string }> {
  const res = await f(`${API}/me/playlists`, {
    method: 'POST',
    headers: { ...auth(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      description: 'Created from YourParties',
      public: false,
    }),
  })
  if (!res.ok) throw new Error(`create playlist failed (${res.status})`)
  const json = (await res.json()) as { id?: string; external_urls?: { spotify?: string } }
  if (!json.id) throw new Error('create playlist returned no id')
  return { id: json.id, url: json.external_urls?.spotify ?? playlistUrl(json.id) }
}

function playlistUrl(id: string): string {
  return `https://open.spotify.com/playlist/${id}`
}

// Read every track URI already on a playlist, paginating the `next` cursor —
// a playlist can already hold more than a page and de-dup silently breaks otherwise.
// Returns null when the playlist can't be reused: gone (404), or not this user's
// (403 — /items only works for a playlist the user owns or collaborates on, so a
// playlist a previous host's account created reads as 403 to the next host). The
// caller then creates a fresh one.
export async function getPlaylistTrackUris(
  token: string,
  playlistId: string,
  f: FetchLike = fetch,
): Promise<Set<string> | null> {
  const uris = new Set<string>()
  // Both keys are asked for: `fields` strips anything not named, so leaving `track`
  // out would make the deprecation-window fallback below unreachable.
  let url: string | null = `${API}/playlists/${encodeURIComponent(playlistId)}/items?${new URLSearchParams({
    fields: 'next,items(item(uri),track(uri))',
    limit: '50', // the documented maximum
  }).toString()}`
  while (url) {
    const res = await f(url, { headers: auth(token) })
    if (res.status === 404 || res.status === 403) return null
    if (!res.ok) throw new Error(`read playlist items failed (${res.status})`)
    const json = (await res.json()) as {
      next?: string | null
      items?: Array<{ item?: { uri?: string } | null; track?: { uri?: string } | null }>
    }
    for (const it of json.items ?? []) {
      // `track` is the deprecated key, still sent during Spotify's transition.
      const uri = it.item?.uri ?? it.track?.uri
      if (uri) uris.add(uri)
    }
    url = json.next ?? null
  }
  return uris
}

// Add URIs in batches of 100 (Spotify's per-request cap).
export async function addTracks(
  token: string,
  playlistId: string,
  uris: string[],
  f: FetchLike = fetch,
): Promise<void> {
  for (let i = 0; i < uris.length; i += 100) {
    const batch = uris.slice(i, i + 100)
    const res = await f(`${API}/playlists/${encodeURIComponent(playlistId)}/items`, {
      method: 'POST',
      headers: { ...auth(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ uris: batch }),
    })
    if (!res.ok) throw new Error(`add tracks failed (${res.status})`)
  }
}

// ---- orchestration ----

export interface ExportSong {
  title: string
  artist?: string | null
}

export interface ExportResult {
  playlistId: string
  playlistUrl: string
  addedCount: number
  skipped: string[]
  alreadyPresent: number
}

// Bounded search concurrency — polite to Spotify, still fast for ~300 songs.
const SEARCH_CONCURRENCY = 5

export async function runExport(
  token: string,
  opts: { playlistId?: string | null; name: string; songs: ExportSong[] },
  f: FetchLike = fetch,
): Promise<ExportResult> {
  // Resolve every song (best-effort). A skipped song is reported, never fatal.
  const resolved = await mapWithConcurrency(opts.songs, SEARCH_CONCURRENCY, async (song) => {
    const uri = await searchTrack(token, song, f)
    return { song, uri }
  })
  const skipped = resolved
    .filter((r) => !r.uri)
    .map((r) => (r.song.artist ? `${r.song.title} · ${r.song.artist}` : r.song.title))
  const matchedUris = resolved.map((r) => r.uri).filter((u): u is string => !!u)

  // Reuse the existing playlist when we have one, else create it. A 404 on the
  // existing-items read means the host deleted it, a 403 that it belongs to
  // another Spotify account (a previous host's) → recreate either way; the callback
  // stores the new id, so the party then points at this host's playlist.
  let playlistId = opts.playlistId ?? null
  let url = playlistId ? playlistUrl(playlistId) : ''
  let existing: Set<string> | null = null
  if (playlistId) {
    existing = await getPlaylistTrackUris(token, playlistId, f)
    if (existing === null) playlistId = null
  }
  if (!playlistId) {
    const created = await createPlaylist(token, opts.name, f)
    playlistId = created.id
    url = created.url
    existing = new Set<string>()
  }

  const present = existing ?? new Set<string>()
  // De-dup against what's already on the playlist AND against earlier matches in
  // this same batch (two party songs can resolve to the same Spotify track).
  // Both cases count as alreadyPresent so addedCount + alreadyPresent + skipped
  // reconciles to the song count — no track silently vanishes from the tally.
  const seen = new Set<string>()
  const toAdd: string[] = []
  let alreadyPresent = 0
  for (const uri of matchedUris) {
    if (present.has(uri) || seen.has(uri)) {
      alreadyPresent++
      continue
    }
    seen.add(uri)
    toAdd.push(uri)
  }

  if (toAdd.length) await addTracks(token, playlistId, toAdd, f)

  return {
    playlistId,
    playlistUrl: url || playlistUrl(playlistId),
    addedCount: toAdd.length,
    skipped,
    alreadyPresent,
  }
}
