'use client'

import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { recordShare } from '@/actions/track'

// Printable A5 invite poster with a QR to the GUEST link. Physical spread for house
// parties / office events. Client-side only (qrcode renders in the browser) — no new
// server surface. Lives on the host dashboard, so it logs link_shared{channel:'qr'}
// as surface:'host' (via the host token, which stays in the host's own client and is
// never encoded into the QR — that only carries the public guest url).
//
// variant 'row' is the Settings panel's compact form: a 72px thumb, one line and a
// Print button. The full poster still renders (visually hidden, not display:none)
// because the print stylesheet prints exactly that element.
export function QrPoster({
  slug,
  hostToken,
  url,
  title,
  variant = 'poster',
}: {
  slug: string
  // Empty on the signed-in owner's dashboard: recordShare then uses slug + session.
  hostToken: string
  url: string
  title: string
  variant?: 'poster' | 'row'
}) {
  const [dataUrl, setDataUrl] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    QRCode.toDataURL(url, { width: 640, margin: 1, errorCorrectionLevel: 'M' })
      .then((d) => {
        if (alive) setDataUrl(d)
      })
      .catch(() => {
        /* QR generation failed — leave the poster without a code rather than crash */
      })
    return () => {
      alive = false
    }
  }, [url])

  const print = () => {
    void recordShare(hostToken, 'qr', slug)
    window.print()
  }

  const poster = (
    <div className="qr-poster" role="group" aria-label="Printable invite poster">
      <p className="qr-poster__eyebrow">You&rsquo;re invited</p>
      <h3 className="qr-poster__title">{title}</h3>
      {dataUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="qr-poster__code" src={dataUrl} alt="Scan to open the invite" width={280} height={280} />
      ) : (
        <div className="qr-poster__code qr-poster__code--loading" aria-hidden />
      )}
      <p className="qr-poster__scan">Scan to RSVP, claim what to bring &amp; add songs</p>
      <p className="qr-poster__url">{url}</p>
    </div>
  )

  if (variant === 'row') {
    return (
      <div className="qr-row">
        {dataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="qr-row__thumb" src={dataUrl} alt="" width={72} height={72} />
        ) : (
          <div className="qr-row__thumb qr-row__thumb--loading" aria-hidden />
        )}
        <p className="qr-row__copy">
          An A5 poster with a QR code to the invite. Stick it on the fridge or the office wall.
        </p>
        <button className="btn btn-ghost btn-sm" type="button" onClick={print} disabled={!dataUrl}>
          Print
        </button>
        <div className="qr-row__hidden" aria-hidden>
          {poster}
        </div>
      </div>
    )
  }

  return (
    <div className="qr">
      {poster}
      <button className="btn btn-ghost btn-block" type="button" onClick={print} disabled={!dataUrl}>
        <span aria-hidden="true">🖨️</span> Print invite poster
      </button>
    </div>
  )
}
