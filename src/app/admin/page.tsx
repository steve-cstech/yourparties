import type { Metadata } from 'next'
import Link from 'next/link'
import { BackHome } from '@/components/Logo'
import { notFound } from 'next/navigation'
import { currentAdmin } from '@/lib/admin'
import { listReports, openReportCounts, type ReportStatus } from '@/lib/reports'
import { getAdminMetrics, getHostSources, metricRows } from '@/lib/metrics'
import { supabaseServer } from '@/lib/supabase-server'
import { AdminReports } from '@/components/AdminReports'

// Founder-only. `notFound()` rather than a redirect or a 403: a stranger probing for
// /admin learns nothing, not even that the page exists.
export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Admin · YourParties',
  robots: { index: false, follow: false },
}

const STATUS_TABS: { key: ReportStatus; label: string }[] = [
  { key: 'open', label: 'Open' },
  { key: 'actioned', label: 'Actioned' },
  { key: 'dismissed', label: 'Dismissed' },
]

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>
}) {
  const admin = await currentAdmin()
  if (!admin) notFound()

  const sp = await searchParams
  const status: ReportStatus = STATUS_TABS.some((t) => t.key === sp.status)
    ? (sp.status as ReportStatus)
    : 'open'

  const [reports, counts, metrics, sources] = await Promise.all([
    listReports(status),
    openReportCounts(),
    getAdminMetrics(),
    getHostSources(),
  ])

  // Which reported parties still exist. One query for the whole page rather than one
  // per report, and it also tells the queue whether "take down" is even available.
  // Same for reported photos: one query, id -> url for the ones still on a wall. A
  // photo report whose id is missing here has already been removed. The two lookups
  // are independent, so they run together.
  const partyIds = [...new Set(reports.map((r) => r.party_id).filter((id): id is string => !!id))]
  const photoIds = [...new Set(reports.map((r) => r.photo_id).filter((id): id is string => !!id))]
  const sb = supabaseServer()
  const [partyRes, photoRes] = await Promise.all([
    partyIds.length ? sb.from('parties').select('id').in('id', partyIds) : null,
    photoIds.length ? sb.from('photos').select('id, image_url').in('id', photoIds) : null,
  ])
  const liveParties: Record<string, boolean> = {}
  for (const p of partyRes?.data ?? []) liveParties[p.id as string] = true
  const livePhotos: Record<string, string> = {}
  for (const p of photoRes?.data ?? []) livePhotos[p.id as string] = p.image_url as string

  const rows = metrics ? metricRows(metrics) : []

  return (
    <main className="shell--wide">
      <header className="page-head">
        <BackHome />
        <h1>Admin</h1>
        <p className="muted">Signed in as {admin.email}.</p>
      </header>

      <section className="card">
        <h2 className="card__title">Success metrics</h2>
        <p className="hint" style={{ marginTop: 0 }}>
          Live, straight from the events table. Bots, hosts and the demo party are excluded at
          write time, so these denominators are clean.
        </p>
        {metrics ? (
          <div className="metrics-wrap" role="region" aria-label="Success metrics table" tabIndex={0}>
            <table className="metrics">
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  <th scope="col">Value</th>
                  <th scope="col">Target</th>
                  <th scope="col">Definition</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <th scope="row">{r.label}</th>
                    <td className="metrics__value">
                      {r.display}
                      {r.onTarget === true && <span className="metrics__flag metrics__flag--on"> on target</span>}
                      {r.onTarget === false && <span className="metrics__flag metrics__flag--off"> below</span>}
                    </td>
                    <td className="muted">{r.target}</td>
                    <td className="muted">{r.definition}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="error">Could not load metrics.</p>
        )}
      </section>

      <section className="card">
        <h2 className="card__title">Where new hosts came from</h2>
        <p className="hint" style={{ marginTop: 0 }}>
          New parties in the last 30 days. &ldquo;From a party&rdquo; means a remix of a real
          party (a guest who converted, or a host hosting again). Website parties show the
          link&rsquo;s campaign tag, else the site that sent them; &ldquo;direct&rdquo; is
          neither (typed in, a bookmark, or a browser that hides where it came from).
        </p>
        {sources === null ? (
          <p className="error">Could not load sources.</p>
        ) : sources.length === 0 ? (
          <p className="muted">No new parties in the last 30 days.</p>
        ) : (
          <div className="metrics-wrap" role="region" aria-label="Where new hosts came from" tabIndex={0}>
            <table className="metrics">
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col">New parties</th>
                </tr>
              </thead>
              <tbody>
                {sources.map((r) => (
                  <tr key={r.source}>
                    <th scope="row">{r.source}</th>
                    <td className="metrics__value">{r.parties}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="card__title">
          Reports {metrics ? <span className="muted">({metrics.open_reports} open)</span> : null}
        </h2>
        <nav className="host-tabs" aria-label="Report status">
          {STATUS_TABS.map((t) => (
            <Link
              key={t.key}
              href={`/admin?status=${t.key}`}
              className={`host-tabs__tab${status === t.key ? ' host-tabs__tab--on' : ''}`}
              aria-current={status === t.key ? 'page' : undefined}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <AdminReports reports={reports} counts={counts} liveParties={liveParties} livePhotos={livePhotos} />
      </section>
    </main>
  )
}
