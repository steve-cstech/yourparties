import 'server-only'
import { reportError } from './monitoring'
import { resendFailure } from './resend-error'
import { OCCASION_COLOURS } from './themes'
import type { TemplateKey } from './types'

export const EMAIL_FROM =
  process.env.EMAIL_FROM || process.env.REMINDER_FROM_EMAIL || 'YourParties <hello@yourparties.com>'

export interface Email {
  to: string
  subject: string
  html: string
  text: string
  // Extra mail headers passed straight to Resend (List-Unsubscribe for guest mail).
  headers?: Record<string, string>
}

/**
 * What became of one send, for callers that must tell "nothing went out" from "may
 * have gone out" (the claim-first guest senders, guest-mail.ts):
 *   - 'sent': Resend accepted it;
 *   - 'refused': definitely not accepted — no key in production, or Resend answered
 *     401, 403 or 429 (a bad or suspended key, an unverified domain, a rate limit or
 *     a used-up quota). A re-run can safely send it;
 *   - 'unknown': a network error, a timeout, a 5xx or any other status (a 400 or 422
 *     rejection of the email itself included: a re-send would only repeat it). Resend
 *     may have accepted it, so the claim must stay (a missed email beats a duplicate).
 */
export type SendOutcome = 'sent' | 'refused' | 'unknown'

/** Resend's HTTP status to an outcome. Pure, so it's unit-tested. */
export function outcomeForStatus(status: number): SendOutcome {
  if (status >= 200 && status < 300) return 'sent'
  if (status === 401 || status === 403 || status === 429) return 'refused'
  return 'unknown'
}

// Each Resend call gives up after this (as push.ts does with Expo): one hung request
// must not eat a cron batch's or a host action's whole time budget.
export const RESEND_TIMEOUT_MS = 8000
// A 429 is retried once, after Resend's retry-after, but only if that is this short:
// its rate limit (10 requests a second per team) clears within a second, while a
// longer wait means a used-up quota that no retry inside this request would fix.
export const RATE_LIMIT_RETRY_MAX_MS = 2000

/**
 * How long to wait before retrying a 429, or null for "don't". Retry-After is either
 * seconds or an HTTP date; missing or unreadable waits 1s. Pure, so it's unit-tested.
 */
export function rateLimitRetryMs(retryAfter: string | null, now: number = Date.now()): number | null {
  const raw = retryAfter?.trim() ?? ''
  if (raw === '') return 1000
  let ms: number
  if (/^\d+(\.\d+)?$/.test(raw)) ms = Math.ceil(Number(raw) * 1000)
  else {
    const at = Date.parse(raw)
    if (Number.isNaN(at)) return 1000
    ms = Math.max(0, at - now)
  }
  return ms <= RATE_LIMIT_RETRY_MAX_MS ? ms : null
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>
export interface SendDeps {
  // All injectable for tests, like push.ts's.
  fetch?: FetchLike
  apiKey?: string
  sleep?: (ms: number) => Promise<void>
}

// Transactional email via Resend. Without RESEND_API_KEY, non-production prints
// the email to the server log (so sign-in links work in local dev) and production
// refuses — a silently-dropped sign-in email is worse than a visible error.
export async function sendEmailOutcome(email: Email, deps: SendDeps = {}): Promise<SendOutcome> {
  const key = 'apiKey' in deps ? deps.apiKey : process.env.RESEND_API_KEY
  if (!key) {
    if (process.env.NODE_ENV === 'production') {
      reportError('email', 'RESEND_API_KEY is not set; cannot send', {
        extra: { subject: email.subject },
        throttle: 'email:no-key',
      })
      return 'refused'
    }
    const headers = email.headers ? `\n${Object.entries(email.headers).map(([k, v]) => `${k}: ${v}`).join('\n')}` : ''
    console.log(`\n[email:dev] to ${email.to} — ${email.subject}${headers}\n${email.text}\n`)
    return 'sent'
  }
  const doFetch: FetchLike = deps.fetch ?? fetch
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const post = () =>
    doFetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to: email.to,
        subject: email.subject,
        html: email.html,
        text: email.text,
        ...(email.headers ? { headers: email.headers } : {}),
      }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    })
  try {
    let res = await post()
    if (res.status === 429) {
      const wait = rateLimitRetryMs(res.headers.get('retry-after'))
      if (wait !== null) {
        await res.body?.cancel().catch(() => {})
        await sleep(wait)
        res = await post()
      }
    }
    if (!res.ok) {
      // Resend's own error name and message say why (addresses stripped, resend-error.ts).
      const body = await res.json().catch(() => null)
      reportError('email', resendFailure(res.status, body), {
        extra: { status: res.status },
        throttle: 'email:resend-status',
      })
    }
    return outcomeForStatus(res.status)
  } catch (err) {
    // A timeout or a dropped connection: the request may have reached Resend.
    reportError('email', 'send threw', { err, throttle: 'email:threw' })
    return 'unknown'
  }
}

/** The boolean form, for callers with no claim to keep or release (sign-in, report alerts). */
export async function sendEmail(email: Email): Promise<boolean> {
  return (await sendEmailOutcome(email)) === 'sent'
}

// One palette for every template — the site's espresso/oatmeal tokens (globals.css
// :root). Email clients won't load our font, so Instrument Sans falls back to system-ui
// (fetching a web font would also tell Google who opened the email).
export const EMAIL_PALETTE = {
  ink: '#24140d',
  page: '#f2ede7',
  card: '#ffffff',
  muted: '#6b5d53',
  accent: '#b42a24',
  line: '#e9e2d7',
} as const
const EMAIL_FONT = "'Instrument Sans',system-ui,-apple-system,'Segoe UI',sans-serif"

// The logo is an image on our canonical host, never siteUrl(): mail sent from a
// preview or local dev still shows it. The wordmark beside it is live text, so the
// name survives a mail app that blocks images.
export const EMAIL_MARK_URL = 'https://www.yourparties.com/brand/email-mark.png'
const SITE_HOME = 'https://www.yourparties.com'
const FOOTER_LINE = 'One link. Everyone pitches in.' // the site's own description (layout.tsx)

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Host-written text that lands in a mail to an address the host doesn't own (a
// sign-in or confirmation email can be requested for ANY address) is cut short, so
// the email can't be used to deliver an attacker's message.
const MAIL_TITLE_MAX = 60
const truncate = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s)
export const truncateTitle = (s: string) => truncate(s, MAIL_TITLE_MAX)

/**
 * The band's colours: the party's occasion, as the guest page's cover band. No
 * template, `custom`, or a key we don't know gets the espresso band. The title sits
 * on the left, over `deep` (white on every `deep` holds 4.5:1, themes.test.ts); the
 * gradient toward `a` only starts past the middle, so a light `a` never sits under it.
 */
export function bandColours(occasion?: TemplateKey | null) {
  const c =
    occasion && Object.hasOwn(OCCASION_COLOURS, occasion) ? OCCASION_COLOURS[occasion] : OCCASION_COLOURS.none
  return { a: c.a, deep: c.deep }
}

interface Band {
  title: string
  when?: string
  occasion?: TemplateKey | null
}

const bandRow = (band: Band) => {
  const { a, deep } = bandColours(band.occasion)
  return (
    `<tr><td bgcolor="${deep}" style="background-color:${deep};background-image:linear-gradient(110deg,${deep} 0%,${deep} 55%,${a} 100%);border-radius:13px 13px 0 0;padding:22px 24px;color:#ffffff">` +
    `<p style="margin:0;font-size:22px;line-height:1.25;font-weight:800;letter-spacing:-0.02em;color:#ffffff">${escapeHtml(truncateTitle(band.title))}</p>` +
    (band.when
      ? `<p style="margin:6px 0 0;font-size:15px;line-height:1.4;font-weight:600;color:#ffffff">${escapeHtml(band.when)}</p>`
      : '') +
    `</td></tr>`
  )
}

// A hidden line at the very top: what the inbox shows under the subject. The filler
// after it stops the mail app from pulling body text into the preview.
const preheaderBlock = (text: string) =>
  `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all">${escapeHtml(text)}${'&#847;&zwnj;&nbsp;'.repeat(40)}</div>`

/**
 * Every email's one wrapper: a whole document that asks mail apps to keep it light
 * (the site has no dark mode, and Apple Mail otherwise greys the card and fades the
 * button), the mark and wordmark on the cream page, one white card with an optional
 * party band, and the footer. Tables, not max-width divs, so Outlook keeps the layout.
 * Inline styles only. `body` is trusted HTML built here from escaped parts.
 */
const emailShell = (o: { preheader: string; heading: string; band?: Band; body: string }) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
  `<meta name="viewport" content="width=device-width,initial-scale=1">` +
  `<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only">` +
  `<style>:root{color-scheme:light only;supported-color-schemes:light only}</style></head>` +
  `<body style="margin:0;padding:0;background:${EMAIL_PALETTE.page};font-family:${EMAIL_FONT};color:${EMAIL_PALETTE.ink}">` +
  preheaderBlock(o.preheader) +
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${EMAIL_PALETTE.page}" style="background:${EMAIL_PALETTE.page}"><tr><td align="center" style="padding:24px 16px">` +
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;font-family:${EMAIL_FONT};font-size:16px;line-height:1.5;color:${EMAIL_PALETTE.ink}">` +
  // Header: the mark and the wordmark.
  `<tr><td style="padding:0 4px 16px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>` +
  `<td style="vertical-align:middle;padding-right:9px"><img src="${EMAIL_MARK_URL}" width="34" height="26" alt="" style="display:block;border:0"></td>` +
  `<td style="vertical-align:middle;font-size:20px;font-weight:800;letter-spacing:-0.03em;color:${EMAIL_PALETTE.ink}">YourParties</td>` +
  `</tr></table></td></tr>` +
  // The card.
  `<tr><td bgcolor="${EMAIL_PALETTE.card}" style="background:${EMAIL_PALETTE.card};border:1px solid ${EMAIL_PALETTE.line};border-radius:14px">` +
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">` +
  (o.band ? bandRow(o.band) : '') +
  `<tr><td style="padding:24px 24px 20px">` +
  `<h1 style="margin:0 0 12px;font-size:24px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;color:${EMAIL_PALETTE.ink}">${escapeHtml(o.heading)}</h1>` +
  o.body +
  `</td></tr></table></td></tr>` +
  // Footer.
  `<tr><td align="center" style="padding:20px 16px 0;font-size:13px;line-height:1.5;color:${EMAIL_PALETTE.muted}">` +
  `${escapeHtml(FOOTER_LINE)} · <a href="${SITE_HOME}" style="color:${EMAIL_PALETTE.muted}">yourparties.com</a></td></tr>` +
  `</table></td></tr></table></body></html>`

const para = (html: string) => `<p style="margin:0 0 14px">${html}</p>`

const emailMuted = (text: string) =>
  `<p style="margin:16px 0 0;color:${EMAIL_PALETTE.muted};font-size:14px;line-height:1.5">${escapeHtml(text)}</p>`

const emailButton = (href: string, label: string) =>
  `<p style="margin:20px 0 4px"><a href="${escapeHtml(href)}" style="display:inline-block;background:${EMAIL_PALETTE.ink};color:#ffffff;padding:13px 24px;border-radius:999px;text-decoration:none;font-weight:600">${escapeHtml(label)}</a></p>`

/** Append the unsubscribe footer every guest email carries (see guest-mail.ts). */
export function withUnsubscribeFooter(email: Email, unsubscribeUrl: string): Email {
  const line = "Don't want emails from YourParties?"
  const footer = `<p style="font-family:${EMAIL_FONT};color:${EMAIL_PALETTE.muted};font-size:13px;margin:8px auto 24px;max-width:560px;padding:0 24px;text-align:center">${escapeHtml(line)} <a href="${escapeHtml(unsubscribeUrl)}" style="color:${EMAIL_PALETTE.accent}">Unsubscribe</a></p>`
  // Inside the document's <body>, never after </html>. Everything host- or
  // guest-written is escaped, so the last </body> is always the shell's own.
  const at = email.html.lastIndexOf('</body>')
  return {
    ...email,
    text: `${email.text}\n\n--\n${line} Unsubscribe: ${unsubscribeUrl}`,
    html: at < 0 ? email.html + footer : email.html.slice(0, at) + footer + email.html.slice(at),
  }
}

// The sign-in email can be sent to any address, so host free text stays out of the
// SUBJECT entirely and is truncated (and escaped) in the body.
// `forApp`: the link only works on the phone that asked for it (it's bound to that
// device), so the email says so.
// Sent to whatever address is typed, so it carries no host-written text at all — not
// even the party title, which could otherwise carry a short message and a web
// address from our real sending address (a phishing route). `savingParty` says the
// link also saves the party the person was looking at. No band: there's no party.
export function signInEmail(link: string, savingParty: boolean, opts: { forApp?: boolean } = {}): Email {
  const { heading, intro, label } = savingParty
    ? {
        heading: 'Save this party to your account',
        intro: "Tap the button to confirm it's you and we'll keep the party you were looking at in your account.",
        label: 'Confirm and save',
      }
    : opts.forApp
      ? {
          heading: 'Sign in to the app',
          intro: 'Open this email on the phone where you asked to sign in, then tap the button. It only works there.',
          label: 'Sign in to the app',
        }
      : { heading: "Here's your sign-in link", intro: "Tap the button and you're in. No password needed.", label: 'Sign in' }
  const small = "The link works once and expires in 20 minutes. Didn't ask for it? Ignore this email and nothing changes."
  return {
    to: '',
    subject: 'Your YourParties sign-in link',
    text: `${heading}\n\n${intro}\n\n${label}: ${link}\n\n${small}`,
    html: emailShell({
      preheader: 'Your link to sign in. It works once, for 20 minutes.',
      heading,
      body: para(escapeHtml(intro)) + emailButton(link, label) + emailMuted(small),
    }),
  }
}

const ALERT_DETAIL_MAX = 300

/**
 * Alert to the founder that a party was reported. Goes to the ADMIN_EMAILS list only.
 * The subject is fixed and the party title is left out entirely (host free text, not
 * needed); the reporter's `detail` is guest free text, so it is truncated and escaped.
 */
export function reportAlertEmail(
  to: string,
  r: { slug: string; reason: string; detail: string | null; photo: boolean },
  adminUrl: string,
): Email {
  const detail = r.detail ? truncate(r.detail, ALERT_DETAIL_MAX) : null
  const facts = `Party: ${r.slug}\nReason: ${r.reason}\nPhoto involved: ${r.photo ? 'yes' : 'no'}`
  return {
    to,
    subject: 'New report on YourParties',
    text: `A party was reported.\n\n${facts}${detail ? `\n\nDetail: ${detail}` : ''}\n\nReview it: ${adminUrl}`,
    html: emailShell({
      preheader: 'A new report is waiting in the queue.',
      heading: 'A party was reported',
      body:
        para(`Party: ${escapeHtml(r.slug)}<br>Reason: ${escapeHtml(r.reason)}<br>Photo involved: ${r.photo ? 'yes' : 'no'}`) +
        (detail ? `<p style="white-space:pre-wrap;margin:0 0 14px">Detail: ${escapeHtml(detail)}</p>` : '') +
        emailButton(adminUrl, 'Open the report queue'),
    }),
  }
}

/**
 * Host announcement, sent only to guests who left an address (and said yes/maybe).
 * The body is host-authored free text and is escaped — a host should never be able
 * to inject markup into a guest's inbox.
 */
export function announcementEmail(
  partyTitle: string,
  body: string,
  guestUrl: string,
  occasion?: TemplateKey | null,
): Email {
  const why = "You're getting this because you asked for updates about this party."
  return {
    to: '',
    subject: `Update: ${partyTitle}`,
    text: `A message from the host of ${partyTitle}:\n\n${body}\n\nOpen the party page: ${guestUrl}\n\n${why}`,
    html: emailShell({
      preheader: `News from ${truncateTitle(partyTitle)}`,
      heading: 'A message from the host',
      band: { title: partyTitle, occasion },
      body:
        `<p style="white-space:pre-wrap;margin:0 0 14px">${escapeHtml(body)}</p>` +
        emailButton(guestUrl, 'Open the party page') +
        emailMuted(why),
    }),
  }
}

/**
 * Confirm a guest address before anything else is sent to it. This is the ONE email
 * an unconfirmed address can receive, and anyone can trigger it for any address, so
 * the wording is fixed and carries no host-written text at all — not even the party
 * title, which could carry a short message and a web address (a phishing route).
 * The person has just typed their address on the party page, so they know which
 * party it is. Sent through sendGuestEmail, so it carries the unsubscribe footer too.
 * No band: no party text may appear.
 */
export function confirmEmail(link: string): Email {
  const heading = 'One quick tap'
  const intro = 'Someone, hopefully you, asked for reminders and updates about a party on YourParties at this address.'
  const label = 'Yes, keep me posted'
  const small =
    "Wasn't you? Just ignore this. We won't email you again unless the button is pressed. The link expires in 7 days."
  return {
    to: '',
    subject: 'Confirm reminders and updates for your party',
    text: `${heading}\n\n${intro}\n\n${label}: ${link}\n\n${small}`,
    html: emailShell({
      preheader: 'Confirm to get reminders and updates about the party.',
      heading,
      body: para(escapeHtml(intro)) + emailButton(link, label) + emailMuted(small),
    }),
  }
}

/**
 * Day-before reminder, to guests who said yes/maybe and left an address. `bringing`
 * is that guest's own claimed items ("Buns ×2"), so the email doubles as a shopping
 * reminder. Everything guest-supplied is escaped: a guest may have named themselves
 * `<img onerror=…>`.
 */
export function reminderEmail(
  partyTitle: string,
  when: string,
  guestUrl: string,
  guestName: string,
  bringing: string[],
  occasion?: TemplateKey | null,
): Email {
  const heading = `Hi ${guestName}, it's nearly party time`
  const bring = bringing.join(', ')
  const next = 'Check the details and add a song to the playlist before you go.'
  return {
    to: '',
    subject: `Coming up: ${partyTitle}, ${when}`,
    text:
      `${heading}\n\n${partyTitle} is ${when}.\n\n` +
      (bringing.length ? `You said you'd bring: ${bring}.\n\n` : '') +
      `${next}\n\nSee the party page: ${guestUrl}`,
    html: emailShell({
      preheader: `${truncateTitle(partyTitle)} is ${when}.`,
      heading,
      band: { title: partyTitle, when, occasion },
      body:
        (bringing.length ? para(`You said you'd bring: <strong>${escapeHtml(bring)}</strong>.`) : '') +
        para(escapeHtml(next)) +
        emailButton(guestUrl, 'See the party page'),
    }),
  }
}

/**
 * Day-after recap, to everyone who left an address (including the guests who
 * couldn't make it — they still want to see the photos). The subject leads with the
 * photos when there are any, because that's the reason to open it. `showWhoCame`
 * mirrors the host's guest-list toggle: the recap page drops "Who came" when it's
 * off, so the email mustn't promise it.
 */
export function recapEmail(
  partyTitle: string,
  guestUrl: string,
  guestName: string,
  photoCount: number,
  showWhoCame: boolean,
  occasion?: TemplateKey | null,
): Email {
  const hasPhotos = photoCount > 0
  const photos = `${photoCount} photo${photoCount === 1 ? '' : 's'}`
  const heading = hasPhotos ? 'The photos are in' : "That's a wrap"
  const line = hasPhotos
    ? `Hi ${guestName}, ${photos} so far. Add yours, ${showWhoCame ? 'see who came ' : ''}and give the playlist another spin.`
    : `Hi ${guestName}, see ${showWhoCame ? 'who came, ' : ''}what everyone brought and how the playlist turned out. Got photos? Add them to the wall.`
  return {
    to: '',
    subject: hasPhotos ? `Photos are in: ${partyTitle}` : `Recap: ${partyTitle}`,
    text: `${heading}: ${partyTitle}\n\n${line}\n\nOpen the recap: ${guestUrl}`,
    html: emailShell({
      preheader: hasPhotos ? `${photos} so far` : 'How it went',
      heading,
      band: { title: partyTitle, occasion },
      body: para(escapeHtml(line)) + emailButton(guestUrl, 'Open the recap'),
    }),
  }
}

/**
 * Host-again, ~11 months after a party whose owner ticked "Remind me next year". Sent
 * once per party, to the owner's own account address, through sendGuestEmail, so it
 * carries the standard unsubscribe link — which stops EVERY email to that address,
 * including ones as a guest at other people's parties. The body says so, and how to
 * stop just these.
 */
export function hostAgainEmail(partyTitle: string, createUrl: string, occasion?: TemplateKey | null): Email {
  const lead = `Nearly a year ago you hosted ${partyTitle}. Fancy doing it again?`
  // Don't promise more than /create gives. It only opens the form: nothing is made
  // until the host presses create. The old bring-list comes back only when the old
  // party had a kind (template_key) and the host keeps it (startingListFor, and
  // insertParty's remix copy), so it "can" start with it. The name and place come
  // back only to a visitor /create recognises as the host (isOriginHost: host cookie
  // or signed-in owner), and this link may be opened on a device with neither.
  const detail =
    '“Host it again” opens a form for your next party, which can start with last time’s bring-list. Sign in first (or open it where you hosted from) and the name and place come back too.'
  const why =
    'You’re getting this because you ticked “Remind me next year” on the dashboard. We send it once per party; untick the box to stop it for another party. The unsubscribe link below stops all our emails to this address, including any about parties you’re a guest at.'
  return {
    to: '',
    subject: `Nearly a year since ${truncateTitle(partyTitle)}`,
    text: `Same time next year?\n\n${lead}\n\n${detail}\n\nHost it again: ${createUrl}\n\n${why}`,
    html: emailShell({
      preheader: `Host ${truncateTitle(partyTitle)} again?`,
      heading: 'Same time next year?',
      band: { title: partyTitle, occasion },
      body: para(escapeHtml(lead)) + para(escapeHtml(detail)) + emailButton(createUrl, 'Host it again') + emailMuted(why),
    }),
  }
}
