// The counting behind scripts/real-parties.mjs, kept pure (no I/O, no imports) so
// test/unit/real-parties.test.ts can pin it. See that script for what it's for.
//
// Every guest count is DISTINCT guest tokens, read from the append-only events table.
// Those events are already written only for real guest traffic (countsAsGuestFunnel:
// no demo, no host holding the host cookie), so nothing is re-filtered here.

const DAY_MS = 86400e3

/** Command line: --since <date> (required), --exclude a,b, --remote, --json. */
export function parseArgs(argv) {
  const out = { since: null, exclude: [], remote: false, json: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--since') out.since = argv[++i] ?? null
    else if (a === '--exclude') out.exclude = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    else if (a === '--remote') out.remote = true
    else if (a === '--json') out.json = true
    else throw new Error(`unknown argument: ${a}`)
  }
  const t = out.since ? Date.parse(out.since) : NaN
  if (Number.isNaN(t)) throw new Error('--since <date> is required (the cutoff, e.g. 2026-11-27T09:00:00Z)')
  out.since = new Date(t).toISOString()
  return out
}

/** True only for a database on this machine. */
export function isLocalUrl(url) {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)
}

const distinct = (events) => new Set(events.map((e) => e.guest_token).filter(Boolean)).size

/**
 * parties:     [{ id, guest_slug, created_at, pass_on_at, origin_party_id }]
 * created:     party_created events for those parties
 * events:      the parties' guest events (views, replies, claims, songs, votes,
 *              cta clicks, recap views, link_shared)
 * conversions: guest_to_host_converted events whose origin is one of the parties
 */
export function summarise({ parties, created, events, conversions }) {
  const slugById = new Map(parties.map((p) => [p.id, p.guest_slug]))
  const createdProps = new Map(created.map((e) => [e.party_id, e.props ?? {}]))
  const byParty = new Map(parties.map((p) => [p.id, []]))
  for (const e of events) byParty.get(e.party_id)?.push(e)

  const rows = parties.map((p) => {
    const evs = byParty.get(p.id) ?? []
    const of = (name) => evs.filter((e) => e.name === name)
    const props = createdProps.get(p.id) ?? {}

    // Each guest's latest reply.
    const latest = new Map()
    for (const e of of('guest_rsvped').sort((a, b) => a.created_at.localeCompare(b.created_at))) {
      if (e.guest_token) latest.set(e.guest_token, e.props?.status)
    }
    const replies = { yes: 0, maybe: 0, no: 0 }
    for (const s of latest.values()) if (s in replies) replies[s]++

    const clicks = of('cta_clicked')
    const clickedBySurface = {}
    for (const surface of new Set(clicks.map((e) => e.props?.surface ?? 'unknown'))) {
      clickedBySurface[surface] = distinct(clicks.filter((e) => (e.props?.surface ?? 'unknown') === surface))
    }

    const firstView = new Map()
    for (const e of of('guest_viewed')) {
      if (!e.guest_token) continue
      const prev = firstView.get(e.guest_token)
      if (!prev || e.created_at < prev) firstView.set(e.guest_token, e.created_at)
    }
    const children = conversions
      .filter((c) => c.origin_party_id === p.id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((c) => {
        const seen = c.guest_token ? firstView.get(c.guest_token) : undefined
        return {
          party_id: c.party_id,
          days: seen ? Math.floor((Date.parse(c.created_at) - Date.parse(seen)) / DAY_MS) : null,
        }
      })

    return {
      slug: p.guest_slug,
      created: p.created_at,
      ref: props.ref ?? null,
      signedIn: props.signed_in === true,
      source: props.source ?? 'web',
      childOf: p.origin_party_id ? (slugById.get(p.origin_party_id) ?? 'another party') : null,
      viewers: distinct(of('guest_viewed')),
      replies,
      claimed: distinct(of('guest_claimed')),
      songs: distinct(of('song_added')),
      voted: distinct(of('date_voted')),
      clicked: distinct(clicks),
      clickedBySurface,
      recapViewers: distinct(of('recap_viewed')),
      passOnOn: !!p.pass_on_at,
      passOnShared: of('link_shared').filter((e) => e.props?.surface === 'pass_on').length,
      children,
    }
  })

  const sum = (k) => rows.reduce((n, r) => n + r[k], 0)
  const totals = {
    parties: rows.length,
    viewers: sum('viewers'),
    replies: {
      yes: rows.reduce((n, r) => n + r.replies.yes, 0),
      maybe: rows.reduce((n, r) => n + r.replies.maybe, 0),
      no: rows.reduce((n, r) => n + r.replies.no, 0),
    },
    claimed: sum('claimed'),
    songs: sum('songs'),
    voted: sum('voted'),
    clicked: sum('clicked'),
    recapViewers: sum('recapViewers'),
    passOnShared: rows.filter((r) => r.passOnShared > 0).length,
    children: rows.reduce((n, r) => n + r.children.length, 0),
  }
  return { rows, totals }
}
