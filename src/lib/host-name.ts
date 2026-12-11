// The host's name as guests see it: what they typed in Party details
// (parties.host_name, 0022), else the first word of the title ("Sam's 30th" →
// "Sam", "James' 40th" → "James"). A first word with no letters (emoji-led
// titles) yields null and host-name copy hides. Pure and client-safe.
export function hostDisplayName(title: string, hostName: string | null | undefined): string | null {
  const typed = hostName?.trim()
  if (typed) return typed
  const word = title.trim().split(/\s+/)[0] ?? ''
  const stripped = word.replace(/['’](s)?$/i, '')
  return /[a-z]/i.test(stripped) ? stripped : null
}
