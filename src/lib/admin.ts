import 'server-only'
import { getSignedInHost } from './host-session'
import type { SignedInHost } from './host-auth'

// Founder-only admin surface. There is no database role to lean on (the app reaches
// Postgres with the single secret key), so the gate is an email allowlist on the
// signed-in host session — which is itself only obtainable by confirming an emailed
// link, so an admin identity is a verified address, not a claim.

/**
 * Allowlisted admin emails, from comma-separated ADMIN_EMAILS.
 *
 * Empty means NOBODY is an admin. That's the fail-closed direction on purpose: a
 * missing or mistyped environment variable must lock the admin surface, never open it.
 */
export function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
}

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false
  return adminEmails().includes(email.trim().toLowerCase())
}

export interface AdminIdentity {
  id: string
  email: string
}

/**
 * The admin decision, split out so its composition is testable without a cookie
 * jar: a session AND an allowlisted email, never either alone. A signed-in host
 * whose email isn't allowlisted gets null, exactly like no session at all.
 */
export function adminFromHost(host: SignedInHost | null): AdminIdentity | null {
  if (!host || !isAdminEmail(host.email)) return null
  return { id: host.id, email: host.email }
}

/** The signed-in host if (and only if) their verified email is allowlisted. */
export async function currentAdmin(): Promise<AdminIdentity | null> {
  return adminFromHost(await getSignedInHost())
}
