import { hostDisplayName } from './host-name'
import type { PassOnGuestView } from './types'

// "Your turn next" words for the web: the old host's group-chat message, the
// recap's call to action and the old page's next-party line. Pure and
// client-safe (types only from types.ts), so the browser and the tests share it.

// The host's "Pass it on" message: their name (as guests see it), the ask, and the
// guest link, which is where a guest picks it up.
export function passOnShareMessage({
  title,
  hostName,
  url,
}: {
  title: string
  hostName: string | null
  url: string
}): string {
  const name = hostDisplayName(title, hostName)
  const lead = name ? `${name} is passing it on` : `${title.trim()} is being passed on`
  return `${lead} — who’s hosting next? ${url}`
}

// The recap's one call to action while a pickup would be honoured (passOn.active:
// passed on, over, not the demo). Null otherwise: the ordinary "Throw the next one".
export function passOnCta(
  passOn: PassOnGuestView | null | undefined,
  title: string,
): { lead: string; ask: string } | null {
  if (!passOn?.active) return null
  const name = hostDisplayName(title, passOn.hostName)
  return { lead: name ? `${name} is passing it on.` : 'This party is being passed on.', ask: 'Your turn to host?' }
}

// Where the pass-on call to action goes. The server decides whether the pickup is
// honoured (passOnHonoured); this link only asks.
export function passOnCreateHref(slug: string): string {
  return `/create?from=${encodeURIComponent(slug)}&via=pass_on`
}

// The old party's recap line for the party that carries it on.
export function nextPartyHeading(hostName: string | null): string {
  const name = hostName?.trim()
  return name ? `${name} is hosting the next one` : 'The next one is on'
}

// Where a remix call to action goes: the pickup while the party is passed on
// (passOnCta isn't null), else the ordinary remix.
export function createCtaHref(slug: string, passOn: { lead: string; ask: string } | null): string {
  return passOn ? passOnCreateHref(slug) : `/create?from=${encodeURIComponent(slug)}`
}

// The cta_clicked surface for the recap's call to action (the desktop card and the
// mobile bar both use it), so the funnel tells a pickup ask from an ordinary one.
export function recapCtaSurface(passOn: { lead: string; ask: string } | null): 'pass_on' | 'recap' {
  return passOn ? 'pass_on' : 'recap'
}

// What ShareButtons sends. With no message: the link (copied), the invite line
// (WhatsApp, email) and the browser's default share sheet. With a message (the
// "Pass it on" message, which ends with the link): the whole message is copied and
// sent, and the share sheet, which takes the link separately, gets the message's
// words alone, so the link is never shared twice.
export interface SharePayload {
  copyText: string
  sheet: { title: string; text: string } | undefined
  whatsappHref: string
  emailHref: string
}
export function sharePayload({ url, message, subject: given }: { url: string; message?: string; subject?: string }): SharePayload {
  const invite = message ?? `You're invited! ${url}`
  // A message's own subject ("It’s on!") when it has one; "Who’s hosting next?" was
  // the first message's, and stays its default.
  const subject = message ? (given ?? 'Who’s hosting next?') : "You're invited!"
  let sheet: SharePayload['sheet']
  if (message) {
    const at = message.lastIndexOf(url)
    // Words only: the link and anything after it (stray punctuation) are dropped.
    const words = at > -1 ? message.slice(0, at) : message
    sheet = { title: subject, text: words.trim() }
  }
  return {
    copyText: message ?? url,
    sheet,
    whatsappHref: `https://wa.me/?text=${encodeURIComponent(invite)}`,
    emailHref: `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(invite)}`,
  }
}
