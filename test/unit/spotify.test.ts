import { describe, it, expect, beforeAll } from 'vitest'
import {
  isConfidentMatch,
  mapWithConcurrency,
  sanitizeSearchTerm,
  searchTrack,
  signState,
  verifyState,
  authorizeUrl,
  runExport,
  SPOTIFY_SCOPES,
  type OauthState,
} from '@/lib/spotify'
import { newOauthNonce } from '@/lib/tokens'
import { spotifyResultCookie, MAX_SONGS_PER_PARTY } from '@/lib/validation'

// These pure helpers read Spotify config from the env. Set deterministic values
// so authorizeUrl / signState don't depend on a local .env.local.
beforeAll(() => {
  process.env.SPOTIFY_CLIENT_ID = 'test-client-id'
  process.env.SPOTIFY_CLIENT_SECRET = 'test-client-secret'
  process.env.SPOTIFY_REDIRECT_URI = 'https://yp.example/api/spotify/callback'
})

describe('isConfidentMatch', () => {
  const cand = (name: string, ...artists: string[]) => ({ name, artists })

  it('matches on exact title + artist', () => {
    expect(
      isConfidentMatch({ title: 'Mr. Brightside', artist: 'The Killers' }, cand('Mr. Brightside', 'The Killers')),
    ).toBe(true)
  })

  it('matches when the query artist is a substring of the candidate artist', () => {
    expect(
      isConfidentMatch({ title: 'Mr Brightside', artist: 'Killers' }, cand('Mr. Brightside', 'The Killers')),
    ).toBe(true)
  })

  it('normalizes away a "(feat. …)" suffix on the title', () => {
    expect(
      isConfidentMatch(
        { title: 'Blinding Lights (feat. Rosalía)', artist: 'The Weeknd' },
        cand('Blinding Lights', 'The Weeknd'),
      ),
    ).toBe(true)
  })

  it('normalizes a trailing "feat." without parentheses', () => {
    expect(
      isConfidentMatch({ title: 'Save Your Tears feat. Ariana', artist: 'The Weeknd' }, cand('Save Your Tears', 'The Weeknd')),
    ).toBe(true)
  })

  it('rejects a clearly different track (→ skip)', () => {
    expect(isConfidentMatch({ title: 'Thriller', artist: 'Michael Jackson' }, cand('Beat It', 'Michael Jackson'))).toBe(
      false,
    )
  })

  it('rejects a title match with the wrong artist', () => {
    expect(isConfidentMatch({ title: 'Yesterday', artist: 'The Beatles' }, cand('Yesterday', 'Boyz II Men'))).toBe(false)
  })

  it('accepts a title-only query when no artist is given', () => {
    expect(isConfidentMatch({ title: 'Dancing Queen' }, cand('Dancing Queen', 'ABBA'))).toBe(true)
  })
})

describe('sanitizeSearchTerm', () => {
  it('strips colons so a title cannot inject a stray field filter', () => {
    // "9 to 5: The Musical" would otherwise become `track:9 to 5: The Musical`,
    // injecting a second ":" the Spotify Search parser mis-reads → silent skip.
    expect(sanitizeSearchTerm('9 to 5: The Musical')).toBe('9 to 5 The Musical')
  })
  it('strips quotes and collapses whitespace', () => {
    expect(sanitizeSearchTerm('  "Heroes"  ')).toBe('Heroes')
  })
  it('leaves an ordinary term untouched', () => {
    expect(sanitizeSearchTerm('Mr. Brightside')).toBe('Mr. Brightside')
  })
})

describe('searchTrack (query construction)', () => {
  // Capture the URL the helper requests via an injected fetch, so we can assert
  // the colon in the title never leaks into the field-filter query.
  const capturingFetch = (captured: { url?: string }): typeof fetch =>
    (async (url: string | URL | Request) => {
      captured.url = String(url)
      return new Response(JSON.stringify({ tracks: { items: [] } }), { status: 200 })
    }) as unknown as typeof fetch

  it('does not let a colon in the title create a stray filter', async () => {
    const captured: { url?: string } = {}
    await searchTrack('tok', { title: '9 to 5: The Musical', artist: 'Dolly Parton' }, capturingFetch(captured))
    const q = new URL(captured.url!).searchParams.get('q') ?? ''
    // exactly the two intended field filters, no third colon from the title
    expect(q.match(/:/g)?.length).toBe(2)
    expect(q).toContain('track:9 to 5 The Musical')
    expect(q).toContain('artist:Dolly Parton')
  })
})

describe('mapWithConcurrency', () => {
  it('preserves input order in the output', async () => {
    const out = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => n * 10)
    expect(out).toEqual([10, 20, 30, 40, 50])
  })

  it('never exceeds the in-flight cap', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const items = Array.from({ length: 20 }, (_, i) => i)
    await mapWithConcurrency(items, 5, async (n) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((r) => setTimeout(r, 1))
      inFlight--
      return n
    })
    expect(maxInFlight).toBeLessThanOrEqual(5)
    expect(maxInFlight).toBeGreaterThan(1)
  })

  it('returns an empty array for empty input', async () => {
    expect(await mapWithConcurrency([], 5, async (n) => n)).toEqual([])
  })
})

describe('signState / verifyState', () => {
  const payload = (over: Partial<OauthState> = {}): OauthState => ({
    slug: 'abcd1234',
    hostToken: 'host-token-xyz',
    nonce: newOauthNonce(),
    exp: Date.now() + 10 * 60 * 1000,
    ...over,
  })

  it('round-trips a valid payload', () => {
    const p = payload()
    const parsed = verifyState(signState(p))
    expect(parsed).toEqual(p)
  })

  it('rejects a tampered signature', () => {
    const signed = signState(payload())
    const tampered = signed.slice(0, -1) + (signed.at(-1) === 'a' ? 'b' : 'a')
    expect(verifyState(tampered)).toBeNull()
  })

  it('rejects a tampered payload body', () => {
    const signed = signState(payload())
    const [body, sig] = signed.split('.')
    const forged = Buffer.from(JSON.stringify(payload({ slug: 'evil' }))).toString('base64url')
    expect(verifyState(`${forged}.${sig}`)).toBeNull()
    // sanity: the original still verifies
    expect(verifyState(`${body}.${sig}`)).not.toBeNull()
  })

  it('rejects an expired payload', () => {
    const p = payload({ exp: Date.now() - 1000 })
    expect(verifyState(signState(p))).toBeNull()
  })

  it('rejects a garbage value', () => {
    expect(verifyState('not-a-token')).toBeNull()
    expect(verifyState('')).toBeNull()
  })

  it('round-trips a payload with special characters (split is on the last dot)', () => {
    // base64url never contains "."; verifyState uses lastIndexOf('.') so the
    // signature delimiter is unambiguous regardless of the payload contents.
    const p = payload({ slug: 'a.b:c/d', hostToken: 'tok.en-with.dots' })
    expect(verifyState(signState(p))).toEqual(p)
  })
})

describe('authorizeUrl', () => {
  it('builds a Spotify authorize URL with scopes, nonce, and encoded redirect_uri', () => {
    const nonce = newOauthNonce()
    const url = new URL(authorizeUrl(nonce))
    expect(url.origin + url.pathname).toBe('https://accounts.spotify.com/authorize')
    expect(url.searchParams.get('client_id')).toBe('test-client-id')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('state')).toBe(nonce)
    expect(url.searchParams.get('scope')).toBe(SPOTIFY_SCOPES)
    expect(url.searchParams.get('redirect_uri')).toBe('https://yp.example/api/spotify/callback')
    expect(url.searchParams.get('show_dialog')).toBe('false')
  })
})

describe('newOauthNonce', () => {
  it('is 32 lowercase hex chars', () => {
    expect(newOauthNonce()).toMatch(/^[0-9a-f]{32}$/)
  })
  it('is different each call', () => {
    expect(newOauthNonce()).not.toBe(newOauthNonce())
  })
})

describe('spotifyResultCookie', () => {
  it('accepts a well-formed result', () => {
    const r = spotifyResultCookie.safeParse({ ok: true, addedCount: 3, skipped: ['A', 'B'] })
    expect(r.success).toBe(true)
  })

  it('defaults skipped to an empty array', () => {
    const r = spotifyResultCookie.safeParse({ ok: true, addedCount: 0 })
    expect(r.success && r.data.skipped).toEqual([])
  })

  it('rejects an oversized skipped list', () => {
    const skipped = Array.from({ length: MAX_SONGS_PER_PARTY + 1 }, (_, i) => `s${i}`)
    expect(spotifyResultCookie.safeParse({ ok: true, addedCount: 0, skipped }).success).toBe(false)
  })

  it('rejects a bad shape', () => {
    expect(spotifyResultCookie.safeParse({ ok: 'yes', addedCount: 'lots' }).success).toBe(false)
  })
})

// Spotify's February 2026 Web API: playlists are created at /me/playlists and their
// entries read and written at /playlists/{id}/items (keyed `item`, with `track`
// deprecated), which 403s unless the user owns or collaborates on the playlist —
// which is exactly "the stored playlist belongs to another host's account".
describe('runExport (the February 2026 endpoints)', () => {
  type Call = { method: string; url: string; body?: unknown }
  const API = 'https://api.spotify.com/v1'

  function spotify(opts: { itemsStatus?: number; items?: unknown[]; itemsNext?: string | null } = {}) {
    const calls: Call[] = []
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url)
      const method = init?.method ?? 'GET'
      calls.push({ method, url: u, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
      if (u.startsWith(`${API}/search?`)) {
        const q = new URL(u).searchParams.get('q') ?? ''
        const title = /track:([^]*?) artist:/.exec(q)?.[1] ?? q
        return json(200, { tracks: { items: [{ uri: `spotify:track:${title.replace(/\s+/g, '-')}`, name: title, artists: [{ name: 'Artist' }] }] } })
      }
      if (u === `${API}/me/playlists` && method === 'POST') {
        return json(201, { id: 'new-pl', external_urls: { spotify: 'https://open.spotify.com/playlist/new-pl' } })
      }
      if (/\/playlists\/[^/]+\/items\?/.test(u) && method === 'GET') {
        if (opts.itemsStatus && opts.itemsStatus !== 200) return json(opts.itemsStatus, { error: { status: opts.itemsStatus } })
        // Like Spotify, honour `fields`: a key the request didn't ask for is stripped.
        const fields = new URL(u).searchParams.get('fields') ?? ''
        const items = (opts.items ?? []).map((it) => {
          const entry = it as Record<string, unknown>
          const kept: Record<string, unknown> = {}
          for (const key of ['item', 'track']) if (fields.includes(`${key}(`) && key in entry) kept[key] = entry[key]
          return kept
        })
        return json(200, { next: opts.itemsNext ?? null, items })
      }
      if (/\/playlists\/[^/]+\/items$/.test(u) && method === 'POST') return json(201, { snapshot_id: 's' })
      // Every removed route, and anything else: a loud failure, so a regression shows.
      return json(410, { error: { message: 'gone: ' + u } })
    }) as unknown as typeof fetch
    return { f, calls }
  }
  const songs = [{ title: 'Song A', artist: 'Artist' }, { title: 'Song B', artist: 'Artist' }]

  it('creates a new playlist at /me/playlists, with no user-id lookup, and adds at /items', async () => {
    const { f, calls } = spotify()
    const res = await runExport('tok', { playlistId: null, name: 'Party', songs }, f)
    expect(res.playlistId).toBe('new-pl')
    expect(res.playlistUrl).toBe('https://open.spotify.com/playlist/new-pl')
    expect(res.addedCount).toBe(2)
    const create = calls.find((c) => c.method === 'POST' && c.url === `${API}/me/playlists`)
    expect(create?.body).toMatchObject({ name: 'Party', public: false })
    expect(calls.some((c) => c.url === `${API}/me` || c.url.includes('/users/'))).toBe(false)
    const add = calls.find((c) => c.method === 'POST' && c.url === `${API}/playlists/new-pl/items`)
    expect(add?.body).toEqual({ uris: ['spotify:track:Song-A', 'spotify:track:Song-B'] })
  })

  it('reads existing entries from /items in pages of 50, keyed item (or the deprecated track)', async () => {
    const { f, calls } = spotify({ items: [{ item: { uri: 'spotify:track:Song-A' } }, { track: { uri: 'spotify:track:Song-B' } }] })
    const res = await runExport('tok', { playlistId: 'old-pl', name: 'Party', songs }, f)
    expect(res.playlistId).toBe('old-pl')
    expect(res.alreadyPresent).toBe(2)
    expect(res.addedCount).toBe(0)
    const read = calls.find((c) => c.method === 'GET' && c.url.includes('/playlists/old-pl/items?'))!
    const params = new URL(read.url).searchParams
    expect(params.get('limit')).toBe('50')
    expect(params.get('fields')).toBe('next,items(item(uri),track(uri))')
    expect(calls.some((c) => c.url.includes('/playlists/old-pl/tracks'))).toBe(false)
  })

  it.each([403, 404])('creates a fresh playlist when the stored one answers %i', async (status) => {
    const { f, calls } = spotify({ itemsStatus: status })
    const res = await runExport('tok', { playlistId: 'theirs', name: 'Party', songs }, f)
    expect(res.playlistId).toBe('new-pl')
    expect(res.addedCount).toBe(2)
    expect(calls.some((c) => c.method === 'POST' && c.url === `${API}/me/playlists`)).toBe(true)
    expect(calls.some((c) => c.url.includes('/playlists/theirs/items') && c.method === 'POST')).toBe(false)
  })
})
