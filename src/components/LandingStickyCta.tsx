'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'

// The landing page's "Create a party" bar for phones and tablets (the guest page's
// sticky bar: .sticky-cta, hidden from 900px by .sticky-cta--mobile, which also
// makes the footer and scroll padding clear it). It shows only between the hero's
// buttons scrolling away and the closing "Got something coming up?" band arriving,
// so there is never a second "Create a party" button on screen at once. It rises in
// each time it appears (a fade under reduced motion). While its button has
// keyboard focus it stays put, so hiding it never drops focus to <body>.
//
// It also steps aside while `pause` (the How-it-works picture) runs under it, in
// the bottom strip of the screen where the bar sits: on a phone the tour's picture
// is as tall as the screen, and the bar would cover its last rows (step 3's bring
// list), the very thing the tour is showing. Watching only that strip keeps the bar
// for the rest of the scroll.
//
// `start`, `end` and `pause` are element ids on the page: the hero's buttons, the
// band, and the walkthrough's picture.
export function LandingStickyCta({ start, end, pause }: { start: string; end: string; pause?: string }) {
  const [inView, setInView] = useState(false)
  const [focused, setFocused] = useState(false)
  const show = inView || focused

  useEffect(() => {
    const startEl = document.getElementById(start)
    const endEl = document.getElementById(end)
    if (!startEl || !endEl || typeof IntersectionObserver === 'undefined') return
    let startPassed = false // the hero's buttons are above the screen
    let endReached = false // the band is on screen, or above it
    let paused = false // the walkthrough's picture is on screen
    const pauseEl = pause ? document.getElementById(pause) : null
    const update = () => setInView(startPassed && !endReached && !paused)
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const r = e.boundingClientRect
        if (e.target === startEl) startPassed = !e.isIntersecting && r.bottom <= 0
        else endReached = e.isIntersecting || r.top < 0
      }
      update()
    })
    io.observe(startEl)
    io.observe(endEl)
    // The bottom 15% of the screen: the bar's own strip. `pause` is a marker at the
    // END of the picture, so the bar steps aside only while the picture's last rows
    // are in that strip, not for the picture's whole height (which left a full
    // screen of the page with no create button).
    const under = new IntersectionObserver(
      (entries) => {
        for (const e of entries) paused = e.isIntersecting
        update()
      },
      // ...and 100px below it: when a tapped step parks the picture's end just under
      // the screen, the bar still stays off its last rows.
      { rootMargin: '-85% 0px 100px 0px' },
    )
    if (pauseEl) under.observe(pauseEl)
    return () => {
      io.disconnect()
      under.disconnect()
    }
  }, [start, end, pause])

  return (
    <div className="sticky-cta--mobile sticky-cta--arrive">
      {show ? (
        <div className="sticky-cta" onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
          <Link href="/create" className="btn btn-primary btn-block">
            Create a party for free
          </Link>
        </div>
      ) : null}
    </div>
  )
}
