'use server'

import { after } from 'next/server'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { reportError } from '@/lib/monitoring'
import { createReport, alertAdminsOfReport } from '@/lib/reports'
import { reportInput, formObject } from '@/lib/validation'
import type { ActionResult } from '@/lib/types'

// Public: anyone who can see a party can report it. Per-IP throttled like every other
// public write. A slug that doesn't resolve is a clean refusal — slug existence is
// already public via the party page itself, so refusing costs a real reporter nothing.
export async function submitReport(fd: FormData): Promise<ActionResult> {
  const parsed = reportInput.safeParse(formObject(fd))
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input' }

  const ip = await clientIp()
  if (!(await rateLimit(`report:${ip}`, 10, 60 * 60 * 1000))) {
    return { ok: false, error: 'Too many reports from this device. Try again later.' }
  }

  const res = await createReport({
    slug: parsed.data.slug,
    reason: parsed.data.reason,
    detail: parsed.data.detail,
    photoId: parsed.data.photo_id,
    reporterIp: ip,
  })
  if (!res.ok) return { ok: false, error: res.error }
  // After the response: the guest never waits on email, and a failure here can't
  // undo or surface on a report that is already filed.
  after(() =>
    alertAdminsOfReport(
      {
        slug: parsed.data.slug,
        reason: parsed.data.reason,
        detail: parsed.data.detail?.trim() || null,
        // createReport refuses a photo id that isn't on this party, so it's verified.
        photo: Boolean(parsed.data.photo_id),
      },
      ip,
    ).catch((e) => reportError('reports', 'report alert failed', { extra: { error: String(e) }, throttle: 'reports:alert-fail' })),
  )
  return { ok: true }
}
