'use server'

import { redirect } from 'next/navigation'
import { createPartyInput, dateOptionInstants, formObject } from '@/lib/validation'
import { SLUG_PATTERN } from '@/lib/tokens'
import { setHostCookie, getGuestToken } from '@/lib/identity'
import { getSignedInHost } from '@/lib/host-session'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { verifyTurnstile, captchaRequiredForIp, captchaRequiredAfterAttempt, CREATE_PER_IP_HOUR, CREATE_RATE_WINDOW_MS } from '@/lib/turnstile'
import { isDemoSlug } from '@/lib/demo'
import {
  getRemixOrigin,
  guestReplyBeforeEnd,
  isOriginHost,
  passOnHonoured,
  pickupTextFriendly,
  PASS_ON_LINKS_PER_DAY,
  PASS_ON_LINKS_PER_GUEST_PER_DAY,
  PASS_ON_LINK_WINDOW_MS,
  type RemixOrigin,
} from '@/lib/parties'
import { insertParty } from '@/lib/create-party'

// Where an error lands: back on /create WITH the remix the visitor came from, so the
// prefill, the attribution and where the host came from (`ref`) survive the retry.
// Read from the raw form (the invalid case runs before anything is parsed): `from` only when it looks like a slug, `via`
// only when the schema accepts it.
function errorUrl(formData: FormData, error: string): string {
  const params = new URLSearchParams({ error })
  const from = formData.get('from')?.toString() ?? ''
  if (SLUG_PATTERN.test(from)) params.set('from', from)
  const via = createPartyInput.shape.via.safeParse(formData.get('via')?.toString())
  if (via.success && via.data) params.set('via', via.data)
  const ref = createPartyInput.shape.ref.safeParse(formData.get('ref')?.toString())
  if (ref.success && ref.data) params.set('ref', ref.data)
  return `/create?${params.toString()}`
}

export async function createParty(formData: FormData): Promise<void> {
  const parsed = createPartyInput.safeParse(formObject(formData))
  if (!parsed.success) {
    // A refused list of dates to vote on gets its own message ("two to six, in the
    // future, each once"); anything else wrong is the generic one.
    const dates = parsed.error.issues.some((i) => i.path[0] === 'date_options')
    redirect(errorUrl(formData, dates ? 'dates' : 'invalid'))
  }
  // The dates to vote on as UTC instants, worked out once here, beside the check that
  // passed them: re-reading them later (after the limits and lookups) could find the
  // nearest one just gone by and quietly create a party with no vote at all.
  const dateInstants = dateOptionInstants(parsed.data)
  if (parsed.data.date_options !== undefined && !dateInstants) redirect(errorUrl(formData, 'dates'))
  const ip = await clientIp()
  // CAPTCHA, only for an IP the limiter already suspects. Peeked BEFORE the counting
  // limit below so the action reads the same pre-attempt state the /create page read
  // when it decided whether to render the widget — otherwise the attempt that crosses
  // the soft threshold is demanded a token its form never showed (off-by-one bounce).
  const captchaToken = formData.get('cf-turnstile-response')?.toString() ?? null
  let captchaPassed = false
  if (await captchaRequiredForIp(ip)) {
    const check = await verifyTurnstile(captchaToken, ip)
    if (!check.success) {
      redirect(errorUrl(formData, 'captcha'))
    }
    captchaPassed = true
  }
  // Basic per-IP throttle: CREATE_PER_IP_HOUR new parties/hour.
  if (!(await rateLimit(`create:${ip}`, CREATE_PER_IP_HOUR, CREATE_RATE_WINDOW_MS))) {
    redirect(errorUrl(formData, 'rate'))
  }
  // Asked again with this attempt counted, so a burst sent at once can't all slip
  // past the peek above.
  if (!captchaPassed && (await captchaRequiredAfterAttempt(ip))) {
    const check = await verifyTurnstile(captchaToken, ip)
    if (!check.success) {
      redirect(errorUrl(formData, 'captcha'))
    }
  }
  const input = parsed.data

  // --- resolve viral origin (best-effort; never blocks creation) ---
  // Three exclusions keep the north-star rate honest:
  // 1. A party remixed from the demo keeps its pre-fill but is NOT attributed:
  //    demo views never enter the guest_viewed denominator.
  // 2. The origin's own host is NOT attributed either — e.g. a host remixing
  //    their own party for the next event. Detected by host cookie (as before
  //    accounts) or, durably, by the origin's owner_id matching the signed-in
  //    account. This leg is deliberately STRICTER than the denominator
  //    (countsAsGuestFunnel checks only demo + host cookie, not owner_id): a
  //    cookie-less signed-in owner can still enter the denominator, but their
  //    remix is dropped from the numerator — which only makes the measured rate
  //    conservative, never inflated. The remix pre-fill still applies in all
  //    cases; only the attribution drops.
  // 3. A click from the host-again email (via=host_again) is the host coming back,
  //    possibly on a device with neither their cookie nor a session. Same rule: it
  //    can only withhold credit.
  // A via=pass_on pickup ("Your turn next") changes none of this: it links the new
  // party to the old one when passOnHonoured accepts it (one of the old party's guests:
  // their guest cookie for it replied before the party was over), its title and host
  // name pass the guest-text filter, and the guest's and the old party's daily link
  // budgets allow; otherwise it is read as if it were absent (an ordinary remix).
  const fromDemo = !!input.from && isDemoSlug(input.from)
  const signedInHost = await getSignedInHost()
  let originPartyId: string | null = null
  let originGuestToken: string | null = null
  // The remix source, demo included. Separate from attribution above.
  let remixSource: RemixOrigin | null = null
  let ownRemix = false
  let via: 'host_again' | 'pass_on' | null = input.via === 'host_again' ? 'host_again' : null
  if (input.from) {
    remixSource = await getRemixOrigin(input.from)
    if (remixSource) {
      ownRemix = await isOriginHost(remixSource, signedInHost)
      if (input.via === 'pass_on') {
        // Order matters: the budgets are spent only by a pickup that would otherwise be
        // linked, the guest's own before the party's, so neither a stranger nor one
        // guest can use up the party's day.
        const replyId = await guestReplyBeforeEnd(remixSource, await getGuestToken(input.from))
        if (
          passOnHonoured(remixSource, { fromDemo, originHost: ownRemix, heldGuestRsvp: replyId !== null }) &&
          pickupTextFriendly(input.title, input.host_name) &&
          (await rateLimit(`pass-on:${remixSource.id}:${replyId}`, PASS_ON_LINKS_PER_GUEST_PER_DAY, PASS_ON_LINK_WINDOW_MS)) &&
          (await rateLimit(`pass-on:${remixSource.id}`, PASS_ON_LINKS_PER_DAY, PASS_ON_LINK_WINDOW_MS))
        ) {
          via = 'pass_on'
        }
      }
      if (!fromDemo && !ownRemix && via !== 'host_again') {
        originPartyId = remixSource.id
        originGuestToken = await getGuestToken(input.from)
      }
    }
  }
  const passOn = via === 'pass_on' && remixSource !== null

  const { partyId, hostToken } = await insertParty({
    draft: {
      title: input.title,
      template_key: input.template_key,
      // Naive wall-clock (from the datetime-local input) read in time_zone →
      // UTC by insertParty, null-safe.
      starts_at: input.starts_at,
      // The browser's own zone (or the host's pick): the typed time is read in it.
      time_zone: input.time_zone,
      // "Not sure when? Let guests vote": when given, the party starts with no date.
      date_options: dateInstants,
      location_text: input.location_text,
      headcount_est: input.headcount_est,
      vibe: input.vibe,
      host_name: input.host_name || null,
    },
    ownerId: signedInHost?.id ?? null,
    origin: {
      remixSource,
      fromDemo,
      ownRemix,
      originPartyId,
      originGuestToken,
      via,
      ...(passOn ? { continuesPartyId: remixSource!.id, showOnPrevious: input.show_on_previous } : {}),
    },
    source: 'form',
    ref: input.ref ?? null,
  })

  // --- host capability cookie (allowed: this is a Server Action, not render) ---
  await setHostCookie(partyId, hostToken)

  redirect(`/created/${hostToken}`)
}
