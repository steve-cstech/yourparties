import * as Clipboard from 'expo-clipboard'
import { Linking, Share } from 'react-native'
import { api, type ShareChannel, type ShareSurface } from './api'
import { withCapability } from './capability'

// The web's ShareButtons.tsx text, verbatim.
export const inviteText = (guestUrl: string) => `You're invited! ${guestUrl}`

export const whatsappUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`

// The host's name as guests see it: the web's hostDisplayName (src/lib/host-name.ts),
// verbatim. The app can't bundle that module's caller, pass-on-text.ts, which
// imports it at runtime (only import-free modules are shared), so share.test.ts
// checks this copy against the web's message.
function hostDisplayName(title: string, hostName: string | null | undefined): string | null {
  const typed = hostName?.trim()
  if (typed) return typed
  const word = title.trim().split(/\s+/)[0] ?? ''
  const stripped = word.replace(/['’](s)?$/i, '')
  return /[a-z]/i.test(stripped) ? stripped : null
}

// The "Pass it on" message for the group chat: the web's passOnShareMessage
// (src/lib/pass-on-text.ts), word for word. It ends with the guest link, where a
// guest picks the party up.
export function passOnMessage({ title, hostName, url }: { title: string; hostName: string | null; url: string }): string {
  const name = hostDisplayName(title, hostName)
  const lead = name ? `${name} is passing it on` : `${title.trim()} is being passed on`
  return `${lead} — who’s hosting next? ${url}`
}

// The old party's line for the one that carries it on: the web's nextPartyHeading
// (src/lib/pass-on-text.ts), word for word (share.test.ts checks it).
export function nextPartyHeading(hostName: string | null): string {
  const name = hostName?.trim()
  return name ? `${name} is hosting the next one` : 'The next one is on'
}

// The invite, or with `message` (which carries the link) that message instead,
// logged with its `surface`.
export async function shareInvite(
  kind: ShareChannel,
  slug: string,
  guestUrl: string,
  opts: { message?: string; surface?: ShareSurface } = {},
): Promise<void> {
  const text = opts.message ?? inviteText(guestUrl)
  if (kind === 'copy') await Clipboard.setStringAsync(opts.message ?? guestUrl)
  // wa.me is not an app-claimed URL, so Linking.openURL is safe here.
  else if (kind === 'whatsapp') await Linking.openURL(whatsappUrl(text))
  else if (kind === 'share_sheet') await Share.share({ message: text })
  // 'qr': the screen renders it.
  // Logging the share never blocks it. It goes out with the party's link and the
  // session together, and an expired session retries with the link alone.
  await withCapability(slug, (cap) =>
    opts.surface ? api.share(slug, kind, cap, opts.surface) : api.share(slug, kind, cap),
  ).catch(() => {})
}
