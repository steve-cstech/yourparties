import { NextResponse, type NextRequest } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { verifyHostBySlug, getOwnedPartyBySlug, constantTimeEqual } from '@/lib/parties'
import { getSignedInHost } from '@/lib/host-session'
import { logEvent } from '@/lib/events'
import { reportError } from '@/lib/monitoring'
import { MAX_SONGS_PER_PARTY } from '@/lib/validation'
import type { SpotifyResultView } from '@/lib/types'
import {
  spotifyEnabled,
  verifyState,
  exchangeCodeForToken,
  runExport,
  OAUTH_COOKIE,
  RESULT_COOKIE,
  MAX_SKIPPED_IN_COOKIE,
  type ExportSong,
} from '@/lib/spotify'

export const runtime = 'nodejs'
// The whole export runs synchronously in this GET: up to MAX_SONGS_PER_PARTY
// searches (concurrency-bounded) + playlist create + paginated de-dup + batched
// adds. Confirm the deploy target allows this (see the plan's Prerequisites).
export const maxDuration = 60

const SECURE = process.env.NODE_ENV === 'production'

// The session-dashboard leg of the either/or rule: the signed-in host (a failed
// lookup reads as signed out, reported by the adapter — this handler must
// redirect on every branch, never throw) and the party only if they own it.
async function ownerFromSession(slug: string) {
  const host = await getSignedInHost()
  return host ? getOwnedPartyBySlug(slug, host.id) : null
}

// The security-critical surface. Every branch REDIRECTS (never renders): back to
// the host page on a known party, or home when we can't safely identify one.
// slug + host_token come EXCLUSIVELY from the signed cookie — never the URL.
export async function GET(req: NextRequest): Promise<NextResponse> {
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
  const params = req.nextUrl.searchParams
  const code = params.get('code')
  const state = params.get('state')
  const oauthError = params.get('error') // e.g. access_denied when consent is refused

  // Build a redirect that ALWAYS clears the single-use oauth cookie, and
  // optionally sets the one-time result flash cookie.
  const back = (path: string, flash?: SpotifyResultView): NextResponse => {
    const res = NextResponse.redirect(new URL(path, site))
    res.cookies.set(OAUTH_COOKIE, '', { path: '/', maxAge: 0 })
    if (flash) {
      const bounded: SpotifyResultView = {
        ...flash,
        skipped: flash.skipped.slice(0, MAX_SKIPPED_IN_COOKIE),
      }
      res.cookies.set(RESULT_COOKIE, JSON.stringify(bounded), {
        httpOnly: true,
        secure: SECURE,
        sameSite: 'lax',
        path: '/',
        maxAge: 300,
      })
    }
    return res
  }

  if (!spotifyEnabled()) return back('/')

  // Validate the signed cookie FIRST (signature + shape + expiry). No valid
  // cookie → we cannot know which party this is for; go home. Covers CSRF,
  // expiry, tampering, and a missing cookie.
  const cookieVal = req.cookies.get(OAUTH_COOKIE)?.value ?? null
  const payload = cookieVal ? verifyState(cookieVal) : null
  if (!payload) return back('/')

  // Back to whichever dashboard the export began from: the host-link route, or
  // the session dashboard when no link was sent (signed-in owner).
  const hostPath = payload.hostToken
    ? `/p/${payload.slug}/host/${payload.hostToken}`
    : `/p/${payload.slug}/host`

  // CSRF: the URL's state MUST equal the nonce bound in the cookie (constant-time).
  if (!state || !constantTimeEqual(state, payload.nonce)) return back('/')

  // Consent denied or Spotify returned an error → graceful failure on the host page.
  if (oauthError || !code) {
    await logEvent({ name: 'spotify_export_failed', props: { reason: oauthError ?? 'no_code' } })
    return back(hostPath, {
      ok: false,
      addedCount: 0,
      skipped: [],
      error: 'Spotify authorization was cancelled.',
    })
  }

  // Re-derive the party from the capability captured at begin time (the same
  // choke point and either/or rule as hostGuard): the host link, or — when the
  // export began from the session dashboard — the signed-in owner of the party.
  const party = payload.hostToken
    ? await verifyHostBySlug(payload.slug, payload.hostToken)
    : await ownerFromSession(payload.slug)
  if (!party) return back('/')

  try {
    const token = await exchangeCodeForToken(code)

    // Load the playlist server-side, party-scoped, hard-bounded so the search
    // fan-out can never exceed the per-party cap.
    const sb = supabaseServer()
    const { data: songRows } = await sb
      .from('songs')
      .select('title, artist')
      .eq('party_id', party.id)
      .order('created_at', { ascending: true })
      .limit(MAX_SONGS_PER_PARTY)
    const songs: ExportSong[] = (songRows ?? []).map((s) => ({
      title: s.title as string,
      artist: (s.artist as string | null) ?? null,
    }))

    const result = await runExport(token, {
      playlistId: party.spotify_playlist_id,
      name: `${party.title} · YourParties`,
      songs,
    })

    await sb
      .from('parties')
      .update({
        spotify_playlist_id: result.playlistId,
        spotify_playlist_url: result.playlistUrl,
        spotify_synced_at: new Date().toISOString(),
      })
      .eq('id', party.id)

    await logEvent({
      name: 'spotify_export_completed',
      party_id: party.id,
      props: {
        added: result.addedCount,
        skipped: result.skipped.length,
        already_present: result.alreadyPresent,
      },
    })

    return back(hostPath, { ok: true, addedCount: result.addedCount, skipped: result.skipped })
  } catch (err) {
    await logEvent({
      name: 'spotify_export_failed',
      party_id: party.id,
      props: { message: err instanceof Error ? err.message : String(err) },
    })
    return back(hostPath, {
      ok: false,
      addedCount: 0,
      skipped: [],
      error: 'Spotify export failed. Please try again.',
    })
  }
}
