import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  createReport,
  alertAdminsOfReport,
  listReports,
  resolveReport,
  openReportCounts,
  takeDownPartyById,
  removePhotoById,
  type ReportRow,
} from '@/lib/reports'
import { COVER_BUCKET, PHOTO_BUCKET, removePartyObjects } from '@/lib/storage'
import { createLoginToken, consumeLoginToken } from '@/lib/host-auth'
import { currentAdmin } from '@/lib/admin'
import { getAdminMetrics, metricRows } from '@/lib/metrics'
import { folderNames, uploadMarkedSet } from '../helpers/image-set'

// Runs against the real local Supabase; self-skips without the secret key.
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)

let sb: SupabaseClient

async function makeParty(title = 'Reported') {
  const slug = 'rp' + rnd(8)
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: 'h' + rnd(24), title })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, slug }
}

// These tests touch ADMIN_EMAILS / session state. Save and restore whatever the
// environment had so a test run can't leak a config change into later tests.
const savedAdminEmails = process.env.ADMIN_EMAILS
afterAll(() => {
  if (savedAdminEmails === undefined) delete process.env.ADMIN_EMAILS
  else process.env.ADMIN_EMAILS = savedAdminEmails
})

dbDescribe('reports + founder admin', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('snapshots slug+title, resolves the party from the slug, and never trusts a client party id', async () => {
    const { id, slug } = await makeParty('Suspect soirée')
    const res = await createReport({ slug, reason: 'spam', detail: ' junk ', reporterIp: '9.9.9.9' })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    const row = (await sb.from('reports').select('*').eq('id', res.id).single()).data as any
    expect(row.party_id).toBe(id) // resolved server-side from the slug
    expect(row.party_slug).toBe(slug)
    expect(row.party_title).toBe('Suspect soirée') // survives a later takedown
    expect(row.detail).toBe('junk') // trimmed
    expect(row.reporter_ip).toBe('9.9.9.9')
    expect(row.status).toBe('open')
  })

  it('refuses to report a party that does not exist', async () => {
    // A clean refusal, not a stored row: slug existence is already public via the
    // party page itself, so there is nothing to protect by storing garbage reports
    // for dead slugs — and refusing keeps probers from flooding the queue.
    const res = await createReport({ slug: 'nope' + rnd(8), reason: 'other', reporterIp: '9.9.9.9' })
    expect(res).toEqual({ ok: false, error: 'That party could not be found.' })
  })

  it('queues by status and resolves without leaking reporter_ip to the queue', async () => {
    const { slug } = await makeParty('Queue target')
    for (const reason of ['spam', 'harassment', 'other'] as const) {
      await createReport({ slug, reason, reporterIp: '8.8.8.8' })
    }

    const open = await listReports('open')
    expect(open.some((r) => r.party_slug === slug)).toBe(true)
    // The queue view-model must never carry the reporter's IP.
    expect(Object.keys(open[0]).sort()).toEqual(
      [
        'id',
        'created_at',
        'party_id',
        'party_slug',
        'party_title',
        'photo_id',
        'reason',
        'detail',
        'status',
        'resolved_at',
        'resolution_note',
      ].sort(),
    )

    const counts = await openReportCounts()
    expect(counts[open.find((r) => r.party_slug === slug)!.party_id as string]).toBe(3)

    const res = await resolveReport(open[0].id, 'dismissed', ' not spam ')
    expect(res.ok).toBe(true)
    const row = (await sb.from('reports').select('*').eq('id', open[0].id).single()).data as any
    expect(row.status).toBe('dismissed')
    expect(row.resolution_note).toBe('not spam')
    expect(row.resolved_at).toBeTruthy()
    // and it leaves the open queue
    expect((await listReports('open')).some((r) => r.id === open[0].id)).toBe(false)
    expect((await listReports('dismissed')).some((r) => r.id === open[0].id)).toBe(true)
  })

  it('takeDownPartyById deletes the party AND closes its open reports (slug-scoped, not id)', async () => {
    // Regression: closing by party_id AFTER the delete matched nothing, because the
    // delete's ON DELETE SET NULL had already blanked reports.party_id. Caught in
    // the browser walkthrough; this pins the fixed, slug-scoped closure.
    const { id, slug } = await makeParty('Doomed')
    const r1 = await createReport({ slug, reason: 'spam', reporterIp: '7.7.7.7' })
    const r2 = await createReport({ slug, reason: 'safety', reporterIp: '7.7.7.8' })
    expect(r1.ok && r2.ok).toBe(true)

    const res = await takeDownPartyById(id, ' walkthrough: gone ')
    expect(res).toEqual({ ok: true, slug })

    // the party is gone…
    const { count } = await sb.from('parties').select('id', { count: 'exact', head: true }).eq('id', id)
    expect(count).toBe(0)
    // …both reports survived with party_id nulled but slug/title intact…
    const rows = (await sb.from('reports').select('*').eq('party_slug', slug).order('created_at')).data as any[]
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.party_id === null && r.party_title === 'Doomed')).toBe(true)
    // …and both were closed as actioned with the recorded reason.
    expect(rows.every((r) => r.status === 'actioned' && r.resolution_note === 'walkthrough: gone' && r.resolved_at)).toBe(true)
    expect((await listReports('open')).some((r) => r.party_slug === slug)).toBe(false)
    expect((await listReports('actioned')).filter((r) => r.party_slug === slug)).toHaveLength(2)
  })

  it('takeDownPartyById on a missing party is a clean error, not a crash', async () => {
    const res = await takeDownPartyById(randomUUID())
    expect(res).toEqual({ ok: false, error: 'That party no longer exists.' })
  })

  it('admin gate: no session in this runner means no admin, whatever the allowlist', async () => {
    // The session+allowlist COMPOSITION is what makes an admin, and that lives in
    // adminFromHost — unit-tested falsifiably in test/unit/reports-admin.test.ts
    // (a signed-in non-allowlisted host gets null). What this can pin against the
    // real DB is the other leg: an allowlisted email with NO session is still null,
    // because a session cookie is a prerequisite the test runner simply cannot have.
    const addr = `Founder.${rnd(6)}@example.com`
    const host = await consumeLoginToken(await createLoginToken(addr, null))
    expect(host).toBeTruthy() // the account exists and is verifiable…

    process.env.ADMIN_EMAILS = addr.toUpperCase()
    expect(await currentAdmin()).toBeNull() // …but no session => no admin
  })

  it('admin_metrics RPC returns the section-1 shape', async () => {
    const m = await getAdminMetrics()
    expect(m).not.toBeNull()
    if (!m) return
    for (const k of [
      'viewers',
      'converters',
      'conversion_pct',
      'parties_created',
      'guests_per_party',
      'participants',
      'participation_pct',
      'k_factor',
      'second_gen',
      'open_reports',
      'repeat_host_pct',
      'host_again_sent',
      'host_again_converted',
      'agent_parties',
      'agent_viewers',
      'agent_converters',
      'agent_conversion_pct',
      'app_parties',
      'app_viewers',
      'app_converters',
      'app_conversion_pct',
      'human_conversion_pct',
    ] as const) {
      expect(typeof m[k]).toBe('number')
      expect(Number.isFinite(m[k])).toBe(true)
    }
    expect(metricRows(m).length).toBe(16)
  })
})

// ---- storage: takedown purge + photo reports (0017) ----
// Real objects in the real local buckets: the point of these is that the PUBLIC URL
// stops serving, which only a real upload can prove.

const TINY = Buffer.from('not-really-a-jpeg') // the bucket checks the declared type only

async function upload(bucket: string, path: string) {
  const { error } = await sb.storage.from(bucket).upload(path, TINY, { contentType: 'image/jpeg' })
  if (error) throw new Error(`upload ${bucket}/${path}: ${error.message}`)
  return sb.storage.from(bucket).getPublicUrl(path).data.publicUrl
}
async function listed(bucket: string, folder: string) {
  const { data, error } = await sb.storage.from(bucket).list(folder, { limit: 1000 })
  if (error) throw new Error(error.message)
  return (data ?? []).filter((o) => o.id !== null).map((o) => o.name)
}
async function makePhotoRow(partyId: string, imageUrl: string) {
  const { data, error } = await sb
    .from('photos')
    .insert({ party_id: partyId, image_url: imageUrl, guest_token: 'g' + rnd(10) })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return data.id as string
}

dbDescribe('storage purge + photo reports', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('takeDownPartyById purges both buckets (orphans too) before closing every report', async () => {
    const { id, slug } = await makeParty('Has files')
    // The last one is an orphan no row points at (e.g. a failed insert after upload).
    const [coverUrl, photoUrl, orphanUrl] = await Promise.all([
      upload(COVER_BUCKET, `${id}/cover-${rnd()}.jpg`),
      upload(PHOTO_BUCKET, `${id}/${rnd()}.jpg`),
      upload(PHOTO_BUCKET, `${id}/orphan-${rnd()}.jpg`),
    ])
    await sb.from('parties').update({ cover_image_url: coverUrl }).eq('id', id)
    const photoId = await makePhotoRow(id, photoUrl)
    expect((await fetch(photoUrl)).status).toBe(200) // precondition: really public

    const partyReport = await createReport({ slug, reason: 'spam', reporterIp: '6.6.6.1' })
    const photoReport = await createReport({ slug, reason: 'harassment', photoId, reporterIp: '6.6.6.2' })
    expect(partyReport.ok && photoReport.ok).toBe(true)

    expect(await takeDownPartyById(id)).toEqual({ ok: true, slug })

    expect(await listed(COVER_BUCKET, id)).toEqual([])
    expect(await listed(PHOTO_BUCKET, id)).toEqual([])
    const statuses = await Promise.all([coverUrl, photoUrl, orphanUrl].map(async (u) => (await fetch(u)).status))
    expect(statuses.every((st) => st !== 200), statuses.join()).toBe(true)
    const rows = (await sb.from('reports').select('status').eq('party_slug', slug)).data as any[]
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.status === 'actioned')).toBe(true)
  })

  it('removePartyObjects collects every page before deleting (none skipped)', async () => {
    // Regression guard: removing while paging by offset shifts the remainder under
    // the cursor. A small page size forces three pages over 12 objects.
    const folder = randomUUID()
    await Promise.all(
      Array.from({ length: 12 }, (_, i) => upload(PHOTO_BUCKET, `${folder}/${String(i).padStart(2, '0')}.jpg`)),
    )
    expect(await listed(PHOTO_BUCKET, folder)).toHaveLength(12)

    expect(await removePartyObjects(sb, folder, { pageSize: 5 })).toEqual({ ok: true, removed: 12 })
    expect(await listed(PHOTO_BUCKET, folder)).toEqual([])
  })

  it('a photo report only stores a photo that is on the reported party (IDOR guard)', async () => {
    const a = await makeParty('Party A')
    const b = await makeParty('Party B')
    const photoOnB = await makePhotoRow(b.id, 'https://example.com/b.jpg')

    // B's photo reported through A's slug: refused, nothing stored.
    const cross = await createReport({ slug: a.slug, reason: 'spam', photoId: photoOnB, reporterIp: '6.6.6.3' })
    expect(cross).toEqual({ ok: false, error: 'That photo could not be found.' })
    const { count } = await sb.from('reports').select('id', { count: 'exact', head: true }).eq('party_slug', a.slug)
    expect(count).toBe(0)

    const ok = await createReport({ slug: b.slug, reason: 'spam', photoId: photoOnB, reporterIp: '6.6.6.3' })
    expect(ok.ok).toBe(true)
    if (!ok.ok) return
    const row = (await sb.from('reports').select('photo_id, party_id').eq('id', ok.id).single()).data as any
    expect(row).toEqual({ photo_id: photoOnB, party_id: b.id })
    expect((await listReports('open')).find((r) => r.id === ok.id)?.photo_id).toBe(photoOnB)
  })

  it('removePhotoById removes the file and row, closes only that photo\'s reports, keeps the party', async () => {
    const { id, slug } = await makeParty('One bad photo')
    const [badUrl, goodUrl] = await Promise.all([
      upload(PHOTO_BUCKET, `${id}/${rnd()}.jpg`),
      upload(PHOTO_BUCKET, `${id}/${rnd()}.jpg`),
    ])
    const bad = await makePhotoRow(id, badUrl)
    const good = await makePhotoRow(id, goodUrl)

    const r1 = await createReport({ slug, reason: 'harassment', photoId: bad, reporterIp: '6.6.6.4' })
    const r2 = await createReport({ slug, reason: 'safety', photoId: bad, reporterIp: '6.6.6.5' })
    const other = await createReport({ slug, reason: 'spam', reporterIp: '6.6.6.6' }) // party-level
    expect(r1.ok && r2.ok && other.ok).toBe(true)
    if (!r1.ok || !r2.ok || !other.ok) return

    expect(await removePhotoById(bad)).toEqual({ ok: true, slug })

    expect((await sb.from('photos').select('id').eq('id', bad).maybeSingle()).data).toBeNull()
    expect((await fetch(badUrl)).status).not.toBe(200)
    // The rest of the party is untouched.
    expect((await sb.from('parties').select('id').eq('id', id).maybeSingle()).data).not.toBeNull()
    expect((await sb.from('photos').select('id').eq('id', good).maybeSingle()).data).not.toBeNull()
    expect((await fetch(goodUrl)).status).toBe(200)

    const rows = (await sb.from('reports').select('id, status, resolution_note, photo_id').eq('party_slug', slug)).data as any[]
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]))
    for (const rid of [r1.id, r2.id]) {
      expect(byId[rid].status).toBe('actioned')
      expect(byId[rid].resolution_note).toBe('Photo removed.')
      expect(byId[rid].photo_id).toBe(bad) // no FK: still names the removed photo
    }
    expect(byId[other.id].status).toBe('open')

    expect(await removePhotoById(bad)).toEqual({ ok: false, error: 'That photo no longer exists.' })
  })

  it('removePhotoById removes a marked photo with every variant, and nothing else', async () => {
    const { id, slug } = await makeParty('Marked photo')
    const bad = await uploadMarkedSet(sb, PHOTO_BUCKET, id, 'photo', rnd())
    const good = await uploadMarkedSet(sb, PHOTO_BUCKET, id, 'photo', rnd())
    const badId = await makePhotoRow(id, bad.url)
    await makePhotoRow(id, good.url)
    expect(await folderNames(sb, PHOTO_BUCKET, id)).toHaveLength(6)

    expect(await removePhotoById(badId)).toEqual({ ok: true, slug })
    expect(await folderNames(sb, PHOTO_BUCKET, id)).toEqual(good.names)
  })

  it('takeDownPartyById purges marked sets with their variants (the folder purge)', async () => {
    const { id, slug } = await makeParty('Marked files')
    const cover = await uploadMarkedSet(sb, COVER_BUCKET, id, 'cover', `cover-${rnd()}`)
    const photo = await uploadMarkedSet(sb, PHOTO_BUCKET, id, 'photo', rnd())
    await sb.from('parties').update({ cover_image_url: cover.url }).eq('id', id)
    await makePhotoRow(id, photo.url)
    expect(await folderNames(sb, COVER_BUCKET, id)).toHaveLength(5)

    expect(await takeDownPartyById(id)).toEqual({ ok: true, slug })
    expect(await folderNames(sb, COVER_BUCKET, id)).toEqual([])
    expect(await folderNames(sb, PHOTO_BUCKET, id)).toEqual([])
  })
})

// The founder alert: dev mode prints each email instead of sending, so console.log
// is the count of emails. The global cap is the process-wide `report-alert:global`
// budget (in memory, per test file), so every call that spends it ('sent' or
// 'failed') is tallied in `spentInFile` and the cap test spends whatever is left: it
// passes run alone or after the others. Each call gets a fresh reporter IP unless a
// test names one, so the per-IP cap stays out of the way.
dbDescribe('report alert to the founder', () => {
  const r = { slug: 'alertslug', reason: 'spam' as const, detail: null, photo: false }
  const CAP = 20
  let spentInFile = 0
  let nextIp = 0
  const alert = async (ip = `198.51.100.${nextIp++}`) => {
    const res = await alertAdminsOfReport(r, ip)
    if (res === 'sent' || res === 'failed') spentInFile++
    return res
  }
  const printed = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter((c) => String(c[0]).includes('[email:dev]')).length
  const capWarnings = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter((c) => c.includes('report alert cap reached')).length

  const saved = process.env.ADMIN_EMAILS
  afterAll(() => {
    if (saved === undefined) delete process.env.ADMIN_EMAILS
    else process.env.ADMIN_EMAILS = saved
  })

  it('is none with no admins configured, and sends nothing', async () => {
    process.env.ADMIN_EMAILS = ''
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(await alert()).toBe('none')
    expect(printed(log)).toBe(0)
    log.mockRestore()
  })

  it('sends one email per admin', async () => {
    process.env.ADMIN_EMAILS = 'a@x.test,b@x.test'
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(await alert()).toBe('sent')
    expect(printed(log)).toBe(2)
    log.mockRestore()
  })

  it('is failed, not sent, when no email goes out', async () => {
    process.env.ADMIN_EMAILS = 'a@x.test'
    const env = process.env as Record<string, string | undefined>
    const nodeEnv = env.NODE_ENV
    env.NODE_ENV = 'production' // no RESEND_API_KEY in production: sendEmail refuses
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await alert()).toBe('failed')
    } finally {
      env.NODE_ENV = nodeEnv
      err.mockRestore()
    }
  })

  it('caps one reporter at 3 a day without spending the shared budget', async () => {
    process.env.ADMIN_EMAILS = 'a@x.test'
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const before = spentInFile
    for (let i = 0; i < 3; i++) expect(await alert('203.0.113.7')).toBe('sent')
    log.mockClear()
    expect(await alert('203.0.113.7')).toBe('capped')
    expect(printed(log)).toBe(0)
    expect(spentInFile).toBe(before + 3)
    log.mockRestore()
  })

  it('caps at 20 calls a day, counting calls not recipients, and warns once', async () => {
    process.env.ADMIN_EMAILS = 'a@x.test,b@x.test'
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    let res: Awaited<ReturnType<typeof alert>> = 'sent'
    let sentHere = 0
    for (let i = 0; i <= CAP && res === 'sent'; i++) {
      res = await alert()
      if (res === 'sent') sentHere++
    }
    expect(res).toBe('capped')
    expect(spentInFile).toBe(CAP) // with any earlier test's calls, exactly the cap
    expect(printed(log)).toBe(sentHere * 2) // two admins per call; nothing for the capped one
    expect(capWarnings(err)).toBe(1)

    log.mockClear()
    expect(await alert()).toBe('capped') // a second capped call: no mail, no second warning
    expect(printed(log)).toBe(0)
    expect(capWarnings(err)).toBe(1)
    log.mockRestore()
    err.mockRestore()
  })
})
