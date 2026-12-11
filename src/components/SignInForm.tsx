'use client'

import { LiveError } from '@/components/LiveError'
import { useEmailLink } from '@/components/use-email-link'
import { focusOnMount } from '@/components/use-focus-keeper'

// The plain /signin form: no party context, just an emailed link that signs the
// host in and lands them on My parties. The save-this-party variant, which also
// attaches a party after verifying its host link, lives in SaveToAccount.
export function SignInForm() {
  const { pending, sentTo, error, onSubmit } = useEmailLink()

  // The confirmation replaces the form (and the focused button): focus moves to
  // its heading, which a screen reader reads, so no live region is needed.
  if (sentTo) {
    return (
      <div className="signin-sent">
        <h2 className="card__title" tabIndex={-1} ref={focusOnMount}>
          Check your inbox
        </h2>
        <p className="ok">
          We&rsquo;ve sent a link to {sentTo}. It works once and expires in 20 minutes.
        </p>
        <p className="muted" style={{ marginTop: 12 }}>
          Nothing arrived? Check spam, or try again in a few minutes.
        </p>
      </div>
    )
  }

  return (
    <div className="signin-form">
      <form onSubmit={onSubmit}>
        <input
          className="input input--pill"
          type="email"
          name="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@email.com"
          aria-label="Your email"
          required
          maxLength={200}
          spellCheck={false}
          enterKeyHint="send"
        />
        <button
          className="btn btn-primary btn-block signin-form__submit"
          type="submit"
          aria-disabled={pending || undefined}
        >
          {pending ? 'Sending…' : 'Email me a sign-in link'}
        </button>
      </form>
      <LiveError error={error} />
    </div>
  )
}
