'use server'

import { cookies } from 'next/headers'
import { supabaseServer } from '@/lib/supabase-server'
import { hostGuard } from '@/lib/parties'
import { newOauthNonce } from '@/lib/tokens'
import { logEvent } from '@/lib/events'
import {
  spotifyEnabled,
  authorizeUrl,
  signState,
  OAUTH_COOKIE,
  OAUTH_TTL_SECONDS,
  RESULT_COOKIE,
} from '@/lib/spotify'

// Secure only in production (localhost/LAN dogfooding is plain http) — matches
// the convention in identity.ts.
const SECURE = process.env.NODE_ENV === 'production'

// Host guard shared with host.ts and account.ts: re-derive party_id server-side
// from the (slug, host_token) capability — never trust the client. See
// src/lib/parties.ts (it lives in lib so it can't become a POST-able action).

type BeginResult = { ok: true; url: string } | { ok: false; error: string }

// Host clicks "Create on Spotify" → verify host, gate on an env-enabled feature
// AND a non-empty playlist (so we skip OAuth entirely for an empty list), mint a
// CSRF nonce, set the signed httpOnly SameSite=Lax cookie, and hand back the
// Spotify authorize URL for the client to navigate to.
export async function beginSpotifyExport(fd: FormData): Promise<BeginResult> {
  if (!spotifyEnabled()) return { ok: false, error: 'Spotify export is not available.' }
  const g = await hostGuard(fd)
  if (!g.ok) return g

  // Empty-playlist gate lives HERE (server-side, party-scoped) so we never reach
  // OAuth for a party with nothing to export.
  const sb = supabaseServer()
  const { count } = await sb
    .from('songs')
    .select('id', { count: 'exact', head: true })
    .eq('party_id', g.partyId)
  if ((count ?? 0) < 1) {
    return { ok: false, error: 'Add at least one song before exporting to Spotify.' }
  }

  const nonce = newOauthNonce()
  const exp = Date.now() + OAUTH_TTL_SECONDS * 1000
  const cookie = signState({ slug: g.slug, hostToken: g.hostToken, nonce, exp })

  const c = await cookies()
  c.set(OAUTH_COOKIE, cookie, {
    httpOnly: true,
    secure: SECURE,
    // MANDATORY Lax (not Strict): the callback is a top-level GET navigation from
    // accounts.spotify.com; a Strict cookie would be dropped on that cross-site
    // redirect and state validation would fail every time.
    sameSite: 'lax',
    path: '/',
    maxAge: OAUTH_TTL_SECONDS,
  })

  await logEvent({ name: 'spotify_export_started', party_id: g.partyId })

  return { ok: true, url: authorizeUrl(nonce) }
}

// Clear the one-time result flash cookie after the host page has rendered its
// banner (render can't clear cookies, but an action can — mirrors ensureHostCookie).
export async function clearSpotifyResult(): Promise<void> {
  const c = await cookies()
  c.set(RESULT_COOKIE, '', { path: '/', maxAge: 0 })
}
