import 'server-only'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Per-request server client using the SECRET key, which bypasses RLS by design.
// Created fresh on each call — never at module scope — so the secret key never
// lives in a long-lived global and requests can't share client state.
//
// The `import 'server-only'` above makes this module a build error if it is ever
// imported into a client component, which is the backstop against leaking the key.
export function supabaseServer(): SupabaseClient {
  const url = process.env.SUPABASE_URL
  const secret = process.env.SUPABASE_SECRET_KEY
  if (!url || !secret) {
    throw new Error(
      'Missing SUPABASE_URL or SUPABASE_SECRET_KEY (server env). See .env.example.',
    )
  }
  return createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}
