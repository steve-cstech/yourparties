// Local runner for the daily email batches.
//
// Production runs these from Vercel Cron (see vercel.json) against the same endpoint,
// so the copy and the idempotency guard have exactly one implementation
// (src/lib/cron-emails.ts) and this script is just a convenience trigger:
//
//   npm run dev                             # in another terminal
//   node scripts/send-reminders.mjs         # day-before reminders
//   node scripts/send-reminders.mjs --recap # day-after recaps
//   node scripts/send-reminders.mjs --host-again # the owner's opt-in host-again emails
//
// Without RESEND_API_KEY the server prints each email to its log instead of sending
// it (see src/lib/email.ts) — that's the local dry run. Because a batch CLAIMS each
// send before sending, a second run skips whatever the first one handled; delete the
// party's email_sends rows if you want to replay it.
const kind = process.argv.includes('--recap')
  ? 'recap'
  : process.argv.includes('--host-again')
    ? 'host_again'
    : 'reminder'
const site = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'
const secret = process.env.CRON_SECRET

let res
try {
  res = await fetch(`${site}/api/cron/emails?kind=${kind}`, {
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  })
} catch (e) {
  console.error(`Could not reach ${site} — is \`npm run dev\` running? (${e.message})`)
  process.exit(1)
}

const body = await res.text()
if (!res.ok) {
  console.error(`Cron endpoint refused (${res.status}): ${body}`)
  process.exit(1)
}
console.log(`${kind} batch: ${body}`)
