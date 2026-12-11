import type { AppDevice } from '@/lib/app-api-types'
import { AppApiError, appJson, appRoute, readJson, requireBearerHost, tooManyRequests } from '@/lib/app-api'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { supabaseServer } from '@/lib/supabase-server'
import { appDeviceEnabledInput, appDeviceInput } from '@/lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The phone's push registration (Milestone 4b). Signed-in hosts only: push reaches
// a party's owner, never a held host link. Each row is tied to the session that
// registered it, so signing out (or an Apple revocation) removes it by cascade.

async function limited() {
  if (!(await rateLimit(`app-device:${await clientIp()}`, 30, 60 * 1000))) throw tooManyRequests()
}

// POST /api/app/v1/devices {expo_push_token, platform} — register (or refresh) this
// phone. The same host keeps their on/off choice; a phone that moves to another
// account (a shared phone) starts switched on for the new one and stops reaching
// the old one.
export const POST = appRoute(async (req) => {
  await limited()
  const host = await requireBearerHost(req)
  const { expo_push_token, platform } = await readJson(req, appDeviceInput)
  const sb = supabaseServer()
  const { data: existing, error } = await sb
    .from('host_devices')
    .select('id, host_id, enabled')
    .eq('expo_push_token', expo_push_token)
    .maybeSingle()
  if (error) throw error
  const now = new Date().toISOString()
  if (existing && existing.host_id === host.id) {
    const { error: upErr } = await sb
      .from('host_devices')
      .update({ session_id: host.sessionId, platform, last_seen_at: now })
      .eq('id', existing.id as string)
    if (upErr) throw upErr
    return appJson({ enabled: existing.enabled as boolean } satisfies AppDevice)
  }
  const { error: upsertErr } = await sb.from('host_devices').upsert(
    { host_id: host.id, session_id: host.sessionId, expo_push_token, platform, enabled: true, last_seen_at: now },
    { onConflict: 'expo_push_token' },
  )
  if (upsertErr) throw upsertErr
  return appJson({ enabled: true } satisfies AppDevice)
})

// PATCH /api/app/v1/devices {expo_push_token, enabled} — the notifications switch.
// Scoped to the caller's own device.
export const PATCH = appRoute(async (req) => {
  await limited()
  const host = await requireBearerHost(req)
  const { expo_push_token, enabled } = await readJson(req, appDeviceEnabledInput)
  const { data, error } = await supabaseServer()
    .from('host_devices')
    .update({ enabled, last_seen_at: new Date().toISOString() })
    .eq('expo_push_token', expo_push_token)
    .eq('host_id', host.id)
    .select('enabled')
  if (error) throw error
  if (!data?.length) throw new AppApiError(404, 'not_found', 'This phone is not registered for notifications.')
  return appJson({ enabled: data[0].enabled as boolean } satisfies AppDevice)
})
