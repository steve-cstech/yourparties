import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { verifyHostBySlug } from '@/lib/parties'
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

// Host-link dashboard: the 256-bit token in the URL is the capability.
export default async function HostPage({
  params,
}: {
  params: Promise<{ slug: string; hostToken: string }>
}) {
  const { slug, hostToken } = await params
  // Constant-time host verification. Wrong/empty token => 404 (don't confirm existence).
  const party = await verifyHostBySlug(slug, hostToken)
  if (!party) notFound()
  return <HostDashboard slug={slug} hostToken={hostToken} party={party} />
}
