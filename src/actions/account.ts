'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { hostGuard, verifyHostBySlug } from '@/lib/parties'
import { logEvent } from '@/lib/events'
import { deleteAccountInput, hostSignInInput, signOutInput, formObject } from '@/lib/validation'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { sendEmail, signInEmail } from '@/lib/email'
import {
  createLoginToken,
  consumeLoginToken,
  LOGIN_TOKEN_MAX_LENGTH,
  createSession,
  deleteSession,
  attachPartyToHost,
  normaliseEmail,
} from '@/lib/host-auth'
import {
  getSignedInHost,
  getSessionCookie,
  setSessionCookie,
  clearSessionCookie,
} from '@/lib/host-session'
import { deleteAccount } from '@/lib/host-account'
import type { ActionResult } from '@/lib/types'
import { reportError } from '@/lib/monitoring'
import { signInEmailRefusal, signInRefusalMessage } from '@/lib/signin-limits'


// Email a sign-in link. With slug + host_token (verified here, never trusted), the
// link also saves that party to the account when confirmed.
export async function requestSignIn(fd: FormData): Promise<ActionResult> {
  const parsed = hostSignInInput.safeParse(formObject(fd))
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  const { slug, host_token } = parsed.data
  const email = normaliseEmail(parsed.data.email)

  // The host link is checked BEFORE the email budget, so a forged one spends no
  // one's allowance and can't tell which pool an address draws on (Vercel Security
  // Review, 2026-11-26). Its own per-IP throttle keeps the lookup cheap to abuse.
  let partyId: string | null = null
  if (slug && host_token) {
    if (!(await rateLimit(`signin-link:${await clientIp()}`, 30, 60 * 1000))) {
      return { ok: false, error: 'Too many sign-in emails. Try again in a little while.' }
    }
    const party = await verifyHostBySlug(slug, host_token)
    if (!party) return { ok: false, error: 'forbidden' }
    partyId = party.id
  }

  // Shared with the app's door: per network, per inbox and overall (signin-limits.ts).
  // The message says when the limit that refused clears: an hour, or tomorrow.
  const refusal = await signInEmailRefusal(email)
  if (refusal) return { ok: false, error: signInRefusalMessage(refusal) }

  const raw = await createLoginToken(email, partyId)
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
  const link = `${site}/auth/verify?token=${encodeURIComponent(raw)}`
  const sent = await sendEmail({ ...signInEmail(link, partyId !== null), to: email })
  if (!sent) return { ok: false, error: "We couldn't send the email just now. Please try again." }
  return { ok: true }
}

// Confirm a sign-in link. A POST from the /auth/verify page, never the GET itself,
// so email link scanners that prefetch URLs can't burn the single-use token.
export async function confirmSignIn(fd: FormData): Promise<void> {
  // This action is invocable with no capability at all (the action id ships in
  // the /auth/verify bundle), so it gets the same per-IP throttle as every other
  // public write — rateLimit fails open if Redis is down, never blocking a real
  // user. The length cap matches hostSignInInput's host_token bound and stops a
  // hostile POST forcing a hash over an arbitrarily large string.
  if (!(await rateLimit(`signin-confirm:${await clientIp()}`, 30, 60 * 1000))) {
    // Not "expired": the link may be fine, the caller has just tried too often.
    redirect('/signin?error=rate')
  }
  const raw = fd.get('token')?.toString() ?? ''
  if (raw.length > LOGIN_TOKEN_MAX_LENGTH) redirect('/signin?error=expired')
  const res = await consumeLoginToken(raw)
  if (!res) {
    // Already signed in? The stale link is irrelevant — go straight to the list
    // instead of showing an "expired" error (and never back through /signin,
    // which must terminate action redirects rather than redirect again).
    if (await getSignedInHost()) redirect('/parties')
    redirect('/signin?error=expired')
  }
  await setSessionCookie(await createSession(res.host.id))
  // Method telemetry, kept symmetrical with the social callbacks so the
  // host_signed_in split (email vs google vs apple) is measurable.
  await logEvent({ name: 'host_signed_in', props: { method: 'email' } })
  // `attached` is the truth of "saved": a party the link named but another
  // account already owns must not be announced as saved.
  if (res.attached === true) redirect('/parties?saved=1')
  if (res.attached === false) redirect('/parties?saved=taken')
  redirect('/parties')
}

// `then=signin` lands on /signin instead of the home page: the "sign in again"
// step before deleting an account, whose session must be fresh.
export async function signOut(fd?: FormData): Promise<void> {
  const raw = await getSessionCookie()
  if (raw) {
    let ended = true
    try {
      await deleteSession(raw)
    } catch (err) {
      ended = false
      reportError('account', 'sign-out failed', { err, throttle: 'account:sign-out' })
    }
    // The session is still live in the database, so don't pretend otherwise: keep
    // the cookie (it still works, and a retry can end it) and say so on /parties,
    // which renders rather than redirects.
    if (!ended) redirect('/parties?signout=failed')
  }
  await clearSessionCookie()
  const parsed = signOutInput.safeParse(fd ? formObject(fd) : {})
  redirect(parsed.success && parsed.data.then === 'signin' ? '/signin' : '/')
}

// Delete the signed-in host's account and every party it owns. The session is
// the only capability (the account is the thing being deleted), it must be under
// 10 minutes old (deleteAccount enforces it), and the form must carry the typed
// DELETE. Every outcome lands on a page that renders rather than redirects.
export async function deleteMyAccount(fd: FormData): Promise<void> {
  const host = await getSignedInHost()
  if (!host) redirect('/account/delete')
  if (!deleteAccountInput.safeParse(formObject(fd)).success) redirect('/account/delete?error=confirm')

  const res = await deleteAccount(host)
  if (!res.ok) {
    // deleteAccount removes every session first, so after a failure the user
    // must sign in again to retry; 'reauth' changed nothing and keeps the cookie.
    if (res.reason === 'failed') await clearSessionCookie()
    redirect(`/account/delete?error=${res.reason}`)
  }
  await clearSessionCookie()
  redirect(res.appleManual ? '/account/deleted?apple=1' : '/account/deleted')
}

// One-tap save for a host who is already signed in. Requires BOTH the verified
// host link and the session, so neither alone can claim a party.
export async function saveToMyAccount(fd: FormData): Promise<ActionResult> {
  const g = await hostGuard(fd)
  if (!g.ok) return g
  const host = await getSignedInHost()
  if (!host) return { ok: false, error: 'Please sign in first.' }
  if (!(await attachPartyToHost(g.partyId, host.id))) {
    return { ok: false, error: 'This party has already been saved to an account.' }
  }
  revalidatePath(`/p/${g.slug}/host`) // session dashboard
  if (g.hostToken) revalidatePath(`/p/${g.slug}/host/${g.hostToken}`)
  revalidatePath('/parties')
  return { ok: true }
}
