'use client'

import Link from 'next/link'
import { useCopy } from './use-copy'
import { CopyStatus } from './CopyStatus'

// The /created page no longer prints the host URL as text; this is the only
// client-side holder of it there. The host is already on a URL that contains the
// token, so putting it in a click handler adds no exposure. If the copy fails the
// link still isn't printed: the dashboard link beside this is the way in.
// It renders the whole "or copy · open the dashboard" line so the failure text can
// sit below the sentence instead of splitting it.
export function CopyHostLink({ url, dashboardHref }: { url: string; dashboardHref: string }) {
  const { copied, failed, copy } = useCopy()
  return (
    <>
      <p className="host-card__foot">
        or{' '}
        <button type="button" className="link-btn" onClick={() => void copy(url)}>
          {copied ? 'copied!' : 'copy the host link'}
        </button>{' '}
        · <Link href={dashboardHref}>open the dashboard →</Link>
      </p>
      <CopyStatus
        copied={copied}
        failed={failed}
        failText="Couldn’t copy the host link — open the dashboard and bookmark it instead."
      />
    </>
  )
}
