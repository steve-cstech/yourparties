'use client'

// Vercel Speed Insights (cookieless page-load timings), on the landing page and /create
// only (landing-analytics.test.ts; /privacy and /trust say so). Its script stays loaded
// after the visitor moves on, and the pages a new host lands on next carry the host link
// in their path, so every event goes through speedEventFor, which sends nothing whose
// address is any other page and cuts the query string (a guest link in ?from=, a source
// in ?ref=) from the two it passes. The collector runs each metric through beforeSend and drops it on
// null (script 0.1.3, read 2026-11-26), so that one filter is the whole control.
//
// softNavs is left ON (its default) deliberately: if it were switched off, the collector
// would stamp each metric with the address at the moment it is SENT, not the page it
// measured, so the landing page's late metrics would be filed under /create and /create's
// own would be dropped for every host who went on to create a party.
import { SpeedInsights } from '@vercel/speed-insights/next'
import { speedEventFor } from '@/lib/speed-event'

export function PageSpeed() {
  return <SpeedInsights beforeSend={speedEventFor} />
}
