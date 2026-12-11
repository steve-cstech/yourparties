import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { getOwnedPartyBySlug } from '@/lib/parties'
import { getSignedInHost } from '@/lib/host-session'
import { HostDashboard } from '@/components/HostDashboard'

export const dynamic = 'force-dynamic'
// Covers the host actions (postAnnouncement among them): an emailed update sends for up to
// ANNOUNCEMENT_SEND_BUDGET_MS (20s) plus one group in flight (announcements.ts), so
// the function's time limit is stated here rather than left to the project default.
export const maxDuration = 60

export const metadata: Metadata = {
  title: 'Host dashboard · YourParties',
  robots: { index: false, follow: false },
}

// Session dashboard for signed-in owners (linked from My parties). The owner's
// session is the capability: the host link never enters this surface's URL or
// DOM, and every action resolves the owner server-side (hostGuard's session
// branch). Anonymous visitors are sent to /signin — a plain navigation, and
// /signin renders its state rather than redirecting, so no loop is possible;
// signed-in non-owners get a 404 that doesn't confirm the party exists.
// (Telemetry note: host share events are token-keyed, so shares from this
// surface aren't logged. Dropping events can't pollute the funnel; putting the
// token in the DOM to keep them would.)
export default async function SessionHostPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const host = await getSignedInHost()
  if (!host) redirect('/signin')
  const party = await getOwnedPartyBySlug(slug, host.id)
  if (!party) notFound()
  return <HostDashboard slug={slug} hostToken="" party={party} />
}
