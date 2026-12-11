'use client'

import { useState, useTransition, type FormEvent } from 'react'
import { requestSignIn } from '@/actions/account'

// Shared submit logic for the two "email me a sign-in link" surfaces: the plain
// /signin form (no party context) and SaveToAccount's save-this-party variant
// (extra slug + host_token fields). The pending/sentTo/error handling is
// identical; the surfaces differ only in copy. The 'forbidden' remap is harmless
// on /signin — requestSignIn can only return it when party fields are present,
// which the plain form never sends.
export function useEmailLink(extra?: Record<string, string>) {
  const [pending, start] = useTransition()
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // The submit buttons are aria-disabled while pending (so they keep focus), so
  // Enter or a click can still land here: one request at a time.
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (pending) return
    const email = String(new FormData(e.currentTarget).get('email') ?? '').trim()
    const fd = new FormData()
    fd.set('email', email)
    for (const [k, v] of Object.entries(extra ?? {})) fd.set(k, v)
    setError(null)
    start(async () => {
      try {
        const res = await requestSignIn(fd)
        if (res.ok) setSentTo(email)
        else
          setError(
            res.error === 'forbidden' ? 'Something went wrong. Reload and try again.' : res.error,
          )
      } catch {
        // The call got no proper answer: the connection dropped, or the browser check
        // on /signin has expired and the firewall answered with its own page. Uncaught,
        // this took the whole page to Next's "This page couldn't load" screen. The
        // email may have been sent all the same (only the answer was lost), and each
        // retry spends one of the network's five a day, so: inbox first.
        setError('That may not have gone through. Check your inbox, and if nothing arrives, reload the page and try again.')
      }
    })
  }

  return { pending, sentTo, error, onSubmit }
}
