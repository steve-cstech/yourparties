'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { confirmGuestEmailToken } from '@/lib/email-consent'
import { verifyUnsubscribeToken, suppressEmail } from '@/lib/guest-mail'

// Guest-email capability actions. Both are reached from a POST button on a page
// the email links to, never from the GET itself, so a link scanner that prefetches
// URLs can neither confirm an address nor unsubscribe one. Both redirect to their
// own page, which RENDERS the outcome (it never redirects again — see the
// action-redirect loop note in CLAUDE.md).

export async function confirmGuestEmail(fd: FormData): Promise<void> {
  if (!(await rateLimit(`email-confirm:${await clientIp()}`, 30, 60 * 1000))) {
    redirect('/email/confirm?result=invalid')
  }
  const target = fd.get('k')?.toString()
  const raw = fd.get('t')?.toString() ?? ''
  if (target !== 'rsvp') redirect('/email/confirm?result=invalid')

  const res = await confirmGuestEmailToken('rsvp', raw)
  if (!res.ok) redirect(`/email/confirm?result=${res.reason}`)
  if (res.slug) revalidatePath(`/p/${res.slug}`)
  redirect(`/email/confirm?result=confirmed${res.slug ? `&p=${encodeURIComponent(res.slug)}` : ''}`)
}

export async function unsubscribeGuestEmail(fd: FormData): Promise<void> {
  if (!(await rateLimit(`unsubscribe:${await clientIp()}`, 30, 60 * 1000))) {
    redirect('/unsubscribe?result=error')
  }
  const email = fd.get('e')?.toString() ?? ''
  const token = fd.get('t')?.toString() ?? ''
  if (!verifyUnsubscribeToken(email, token)) redirect('/unsubscribe?result=invalid')
  redirect(`/unsubscribe?result=${(await suppressEmail(email)) ? 'done' : 'error'}`)
}
