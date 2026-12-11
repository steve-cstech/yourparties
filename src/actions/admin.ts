'use server'

import { revalidatePath } from 'next/cache'
import { currentAdmin } from '@/lib/admin'
import { removePhotoById, resolveReport, takeDownPartyById } from '@/lib/reports'
import { removePhotoInput, resolveReportInput, takeDownInput, formObject } from '@/lib/validation'
import type { ActionResult } from '@/lib/types'

// Every action here re-checks the admin allowlist on the SERVER. The /admin page also
// gates, but that's only a render-time convenience — these are POST-able endpoints, so
// the check has to live here too.
async function requireAdmin(): Promise<ActionResult | null> {
  const admin = await currentAdmin()
  if (!admin) return { ok: false, error: 'Not authorised.' }
  return null
}

export async function resolveReportAction(fd: FormData): Promise<ActionResult> {
  const denied = await requireAdmin()
  if (denied) return denied
  const parsed = resolveReportInput.safeParse(formObject(fd))
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  const res = await resolveReport(parsed.data.report_id, parsed.data.status, parsed.data.note)
  if (!res.ok) return { ok: false, error: res.error }
  revalidatePath('/admin')
  return { ok: true }
}

/**
 * Take a party down: delete it, and close out every open report about it as actioned.
 * The destructive path a human decides on, so it takes an explicit confirm value
 * (like the host's own delete) and records the reason on each report it closes.
 * Data logic lives in takeDownPartyById (src/lib/reports.ts) where it's tested.
 */
export async function takeDownParty(fd: FormData): Promise<ActionResult> {
  const denied = await requireAdmin()
  if (denied) return denied
  const parsed = takeDownInput.safeParse(formObject(fd))
  if (!parsed.success) return { ok: false, error: 'Invalid input' }
  if (parsed.data.confirm !== 'DELETE') return { ok: false, error: 'Type DELETE to confirm.' }

  const res = await takeDownPartyById(parsed.data.party_id, parsed.data.note)
  if (!res.ok) return { ok: false, error: res.error }

  revalidatePath('/admin')
  return { ok: true }
}

/**
 * Remove one reported photo (file + row) and close the open reports about it, without
 * taking the party down. Data logic lives in removePhotoById (src/lib/reports.ts).
 */
export async function removeReportedPhoto(fd: FormData): Promise<ActionResult> {
  const denied = await requireAdmin()
  if (denied) return denied
  const parsed = removePhotoInput.safeParse(formObject(fd))
  if (!parsed.success) return { ok: false, error: 'Invalid input' }

  const res = await removePhotoById(parsed.data.photo_id, parsed.data.note)
  // A slug means the photo is gone (even if closing its reports failed), so the
  // pages that showed it must refresh. 'layout' covers the guest page AND both host
  // dashboards (HostAdmin lists photos), without needing the host token.
  if (res.slug) revalidatePath(`/p/${res.slug}`, 'layout')
  revalidatePath('/admin')
  if (!res.ok) return { ok: false, error: res.error }
  return { ok: true }
}
