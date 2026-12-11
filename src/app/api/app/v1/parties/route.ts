import type { AppCreatedParty } from '@/lib/app-api-types'
import { appIsOriginHost, appJson, appRoute, AppApiError, bearerHost, readJson, tooManyRequests } from '@/lib/app-api'
import { insertParty, NO_ORIGIN, type PartyOrigin } from '@/lib/create-party'
import { reportError } from '@/lib/monitoring'
import { getRemixOrigin } from '@/lib/parties'
import { siteUrl } from '@/lib/site-url'
import { clientIp, rateLimit, secondsUntilWindowEnd } from '@/lib/rate-limit'
import { captchaRequiredAfterAttempt, captchaRequiredForIp, CREATE_PER_IP_HOUR, CREATE_RATE_WINDOW_MS } from '@/lib/turnstile'
import {
  APP_CREATE_KEYS,
  appCreatePartyInput,
  dateOptionInstants,
  appHostFields,
  jsonFields,
  readableIssues,
} from '@/lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST /api/app/v1/parties — create a party from the app. Anonymous works (the
// response carries the new party's own host link to its creator); a bearer session
// makes the account the owner. `from` is "host this again": it needs the origin's
// capability (its link in X-Host-Token, or the owner's session), so the app never
// credits a conversion — a remix here is always the host's own.
export const POST = appRoute(async (req) => {
  const sessionHost = await bearerHost(req)

  const raw = jsonFields(await readJson(req, appHostFields(APP_CREATE_KEYS)))
  const parsed = appCreatePartyInput.safeParse(raw)
  if (!parsed.success) {
    throw new AppApiError(400, 'invalid_request', 'Some fields need fixing.', { issues: readableIssues(parsed.error) })
  }
  const input = parsed.data
  // Worked out beside the check that passed them (see the web action).
  const dateInstants = dateOptionInstants(input)
  if (input.date_options !== undefined && !dateInstants) {
    throw new AppApiError(400, 'invalid_request', 'Some fields need fixing.', {
      issues: [{ field: 'date_options', message: 'Pick dates in the future.' }],
    })
  }

  // Before the limits, like validation: a refused remix costs none of the IP's
  // create budget, which the web form shares.
  let origin: PartyOrigin = NO_ORIGIN
  if (input.from) {
    const remixSource = await getRemixOrigin(input.from)
    if (!remixSource || !(await appIsOriginHost(req, input.from, remixSource, sessionHost))) {
      throw new AppApiError(400, 'from_not_yours', 'You can only host again a party you manage.')
    }
    // The demo is never "yours", so fromDemo is always false here.
    origin = { remixSource, fromDemo: false, ownRemix: true, originPartyId: null, originGuestToken: null, via: null }
  }

  const ip = await clientIp()
  // Peeked before the counting limit, in the same order as the web action and for
  // the same reason. Phones behind carrier NAT share an IPv4 address, so app hosts
  // meet this sooner than web hosts; the web fallback is the answer — raise the soft
  // limit from data.
  if (await captchaRequiredForIp(ip)) {
    throw new AppApiError(
      429,
      'captcha_required',
      `We need a quick check before more parties from this network. Finish this one at ${siteUrl()}/create.`,
    )
  }
  // The web action's key: one budget per IP across both doors.
  if (!(await rateLimit(`create:${ip}`, CREATE_PER_IP_HOUR, CREATE_RATE_WINDOW_MS))) {
    throw tooManyRequests(secondsUntilWindowEnd(CREATE_RATE_WINDOW_MS))
  }
  // Again with this attempt counted: a burst sent at once all peeked the same low count.
  if (await captchaRequiredAfterAttempt(ip)) {
    throw new AppApiError(
      429,
      'captcha_required',
      `We need a quick check before more parties from this network. Finish this one at ${siteUrl()}/create.`,
    )
  }

  let created
  try {
    created = await insertParty({
      draft: {
        title: input.title,
        template_key: input.template_key,
        starts_at: input.starts_at,
        time_zone: input.time_zone,
        location_text: input.location_text,
        headcount_est: input.headcount_est,
        vibe: input.vibe,
        // "Find the date": parsed by the web form's own rule; the party then starts
        // with no date.
        date_options: dateInstants,
      },
      ownerId: sessionHost?.id ?? null,
      origin,
      source: 'app',
    })
  } catch (err) {
    reportError('app-api', 'create failed', { err })
    throw new AppApiError(500, 'server_error', 'Could not create the party. Try again.')
  }

  const site = siteUrl()
  return appJson(
    {
      slug: created.guestSlug,
      hostToken: created.hostToken,
      guestUrl: `${site}/p/${created.guestSlug}`,
      hostUrl: `${site}/p/${created.guestSlug}/host/${created.hostToken}`,
    } satisfies AppCreatedParty,
    201,
  )
})
