// One log line for a send Resend refused: the status plus Resend's own error name and
// message ({ statusCode, name, message }), so a refusal says why. Any email address in
// the message is replaced, so the line never carries one to the console or Sentry.
// Pure (no imports), so it is unit-tested. The part before the @ may hold an apostrophe
// (o'brien@): stopping there left "o'[address]" in the log. A quoted address then loses
// its opening quote too, which is fine: too much removed, never too little.
const ADDRESS = /[^\s<>"`,;:()[\]]+@[^\s<>"'`,;:()[\]]+/g
const MAX = 240

export function resendFailure(status: number, body: unknown): string {
  const base = `Resend responded ${status}`
  if (!body || typeof body !== 'object') return base
  const { name, message } = body as { name?: unknown; message?: unknown }
  if (typeof name !== 'string' || !name) return base
  const detail = typeof message === 'string' && message ? `: ${message.replace(ADDRESS, '[address]')}` : ''
  const line = `${base}: ${name}${detail}`
  return line.length > MAX ? `${line.slice(0, MAX - 1)}…` : line
}
