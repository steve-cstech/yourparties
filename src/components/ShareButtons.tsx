'use client'

import { useRef } from 'react'
import { recordShare, recordGuestShare } from '@/actions/track'
import { shareOutcome } from '@/lib/share-outcome'
import { sharePayload } from '@/lib/pass-on-text'
import { useCopy } from './use-copy'
import { CopyStatus } from './CopyStatus'

// Identity-agnostic share widget. The discriminated union keeps the boundary
// serializable (Server Components can only pass data, not closures) while keeping
// the host token OFF any guest surface: a guest caller passes only its public slug,
// and the host token never reaches this component in guest mode.
// A host caller may add its slug (the signed-in owner's dashboard has no host token;
// recordShare then resolves the party from the slug and the session) and a surface
// ('pass_on' for the "Pass it on" message; absent is the ordinary host share).
export type ShareIdentity =
  | { mode: 'host'; hostToken: string; slug?: string; surface?: 'pass_on' }
  | { mode: 'guest'; slug: string }

// Opens the native share sheet. Returns true when the sheet did its job — a
// completed share or the person cancelling it (AbortError) — and false when the
// browser has no sheet or it failed for any other reason, so the caller falls
// back (copy / popover). onShared runs only for a completed share.
export async function nativeShare(
  url: string,
  onShared: () => void,
  data: { title?: string; text?: string } = { title: "You're invited!" },
): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.share) return false
  try {
    await navigator.share({ url, ...data })
  } catch (err) {
    return shareOutcome(err) === 'cancelled' // a cancel isn't a share: don't log
  }
  onShared()
  return true
}

// Used on host screens (/created, admin) where the host shares the GUEST link, and
// on the guest page itself where a guest forwards the invite to their own chat.
// layout: 'default' is the stacked widget (guest share popover, host dashboard);
// 'created' is the /created page's one-row URL + Copy, a full-width Share… on phones
// (the native sheet), and a WhatsApp + Email row (a computer has no sheet).
// Both log the same channel strings — copy / whatsapp / email / share_sheet — to link_shared.
// `message` (optional, default layout) replaces the invite line with a ready-made
// message that ends with the link — the "Pass it on" group-chat message: the box
// shows it, Copy copies all of it, and WhatsApp, email and the share sheet send it.
export function ShareButtons({
  url,
  share,
  layout = 'default',
  message,
  subject,
}: {
  url: string
  share: ShareIdentity
  layout?: 'default' | 'created'
  message?: string
  // The message's email subject and share-sheet title ("It’s on!"); the pass-on
  // message's when absent.
  subject?: string
}) {
  const { copied, failed, copy: copyText } = useCopy()
  const urlRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  // What is copied and sent (sharePayload): the share sheet takes the link
  // separately, so with a message it gets the message's words alone.
  const { copyText: toCopy, sheet, whatsappHref, emailHref } = sharePayload({ url, message, subject })

  // Dispatch the funnel write to the right slug/host-keyed action for this surface.
  const log = (channel: string) => {
    if (share.mode === 'host') void recordShare(share.hostToken, channel, share.slug, share.surface)
    else void recordGuestShare(share.slug, channel)
  }

  // Logs 'copy' only when the link (or the message) reached the clipboard. When it
  // didn't, it is selected in the box beside the button, ready to copy by hand.
  const copy = async () => {
    if (await copyText(toCopy)) log('copy')
    else {
      urlRef.current?.focus()
      urlRef.current?.select()
    }
  }

  const share_ = async () => {
    if (!(await nativeShare(url, () => log('share_sheet'), sheet))) {
      await copy() // fallback logs 'copy' itself; no double-count
    }
  }

  if (layout === 'created') {
    return (
      <div className="share share--created">
        <div className="share-row">
          <input
            className="input share__url"
            readOnly
            value={url}
            aria-label="Guest invite link"
            ref={urlRef}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button className="btn btn-primary" onClick={copy}>
            {copied ? 'Copied!' : 'Copy'}
          </button>
        </div>
        <CopyStatus copied={copied} failed={failed} />
        <button className="btn btn-primary btn-block share-sheet-btn" onClick={share_}>
          Share…
        </button>
        {/* Share… above is the phone's way in (its sheet has Messages and email);
            a computer has no sheet, so the row names the two apps it can open. */}
        <div className="share-channels">
          <a
            className="btn btn-ghost"
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => log('whatsapp')}
          >
            WhatsApp
          </a>
          <a className="btn btn-ghost" href={emailHref} onClick={() => log('email')}>
            Email
          </a>
        </div>
      </div>
    )
  }

  return (
    <div className="share">
      {message ? (
        <textarea
          className="input share__message"
          readOnly
          value={message}
          rows={3}
          aria-label="Message to share"
          ref={urlRef}
          onFocus={(e) => e.currentTarget.select()}
        />
      ) : (
        <input
          className="input share__url"
          readOnly
          value={url}
          aria-label="Guest invite link"
          ref={urlRef}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      <div className="row">
        <button className="btn btn-primary" onClick={copy}>
          {copied ? 'Copied!' : message ? 'Copy message' : 'Copy link'}
        </button>
        <button className="btn btn-ghost" onClick={share_}>
          Share…
        </button>
      </div>
      <CopyStatus copied={copied} failed={failed} />
      <div className="share-channels">
        <a
          className="btn btn-ghost"
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => log('whatsapp')}
        >
          WhatsApp
        </a>
        <button className="btn btn-ghost" onClick={share_}>
          Messages
        </button>
        <a className="btn btn-ghost" href={emailHref} onClick={() => log('email')}>
          Email
        </a>
      </div>
    </div>
  )
}
