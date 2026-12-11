'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { hostSource, sourceLinkHref } from '@/lib/host-source'

// Landing page only. The page is served from a cached copy, so where this visitor came
// from (a campaign tag, or the referring site) is known only here, in the browser. It
// rides on in the link (?ref=) to /create and to the live example (demoPath), whose
// "create your own" passes it on, and is stored nowhere on the device.
//
// Every such link gets the new href (new tab, copy link), including links that mount
// later, such as the sticky bar. A plain click is routed here too, because a Next
// <Link> navigates to its own href prop, not the attribute; the listener is on
// document in the capture phase, so it runs before React's handlers and stops them.
export function CreateLinkSource({ demoPath = null }: { demoPath?: string | null }) {
  const router = useRouter()
  useEffect(() => {
    const source = hostSource(window.location.search, document.referrer, window.location.host)
    if (!source) return
    const rewrite = (root: ParentNode) => {
      for (const a of root.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')) {
        const next = sourceLinkHref(a.getAttribute('href'), source, demoPath)
        if (next && next !== a.getAttribute('href')) a.setAttribute('href', next)
      }
    }
    rewrite(document)
    const observer = new MutationObserver(() => rewrite(document))
    observer.observe(document.body, { childList: true, subtree: true })
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a')
      if (!a || (a.target && a.target !== '_self')) return
      const next = sourceLinkHref(a.getAttribute('href'), source, demoPath)
      if (!next) return
      e.preventDefault()
      e.stopPropagation()
      router.push(next)
    }
    document.addEventListener('click', onClick, true)
    return () => {
      observer.disconnect()
      document.removeEventListener('click', onClick, true)
    }
  }, [router, demoPath])
  return null
}
