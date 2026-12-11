'use client'

// The nav's "How it works" is a button, not an anchor: the hero band sits above
// #how, so a plain hash jump would land the heading flush against the viewport
// edge. scrollTo (not scrollIntoView) lets us leave a little air above the section
// and honour reduced motion — scrollIntoView's smooth behaviour ignores it in
// some browsers.
export function ScrollToHow({ className }: { className?: string }) {
  function go() {
    const el = document.getElementById('how')
    if (!el) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({
      top: el.getBoundingClientRect().top + window.scrollY - 16,
      behavior: reduced ? 'auto' : 'smooth',
    })
  }
  return (
    <button type="button" className={className} onClick={go}>
      How it works
    </button>
  )
}
