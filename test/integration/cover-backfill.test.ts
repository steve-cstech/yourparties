import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { disarm, faults, faulty } from '../helpers/faulty-client'
import { folderNames, uploadMarkedSet } from '../helpers/image-set'
import { listCoverCandidates, runCoverBackfill } from '@/lib/cover-backfill'
import { normalizeImage } from '@/lib/image'
import { COVER_BUCKET, deletePartyWithFiles } from '@/lib/storage'
import { imageObjectPaths, isMarked } from '@/lib/image-variants'

// The legacy-cover backfill (scripts/backfill-image-variants.mjs) against the real
// local Supabase. Every run is scoped by its own party's slug, so parties other tests
// (or other sessions) left in the shared database are never touched.

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n)
const HOUR = 60 * 60 * 1000

let sb: SupabaseClient
const created: string[] = [] // every party this file makes, purged (rows + files) in afterAll

// A JPEG fixture like the ones normalizeImage stores.
async function cleanJpeg() {
  const raw = await sharp({ create: { width: 1800, height: 1200, channels: 3, background: '#ffaa33' } }).png().toBuffer()
  const img = await normalizeImage(new Blob([new Uint8Array(raw)]))
  if (!img.ok) throw new Error(img.error)
  return img.bytes
}

// A party with a cover stored the way pre-variant code stored it: one cleaned JPEG
// at `<id>/cover-<uuid>.jpg`, the row pointing at its public URL.
async function legacyParty(
  startsAt: string | null = new Date(Date.now() + 48 * HOUR).toISOString(),
  file: { bytes?: Buffer; ext?: string; contentType?: string } = {},
) {
  const slug = 'bf' + rnd(8)
  const { data, error } = await sb
    .from('parties')
    .insert({ guest_slug: slug, host_token: 'h' + rnd(24), title: 'Backfill', starts_at: startsAt })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  const id = data.id as string
  created.push(id)
  const bytes = file.bytes ?? (await cleanJpeg())
  const path = `${id}/cover-${randomUUID()}.${file.ext ?? 'jpg'}`
  const up = await sb.storage.from(COVER_BUCKET).upload(path, bytes, { contentType: file.contentType ?? 'image/jpeg' })
  if (up.error) throw new Error(up.error.message)
  const url = sb.storage.from(COVER_BUCKET).getPublicUrl(path).data.publicUrl
  await sb.from('parties').update({ cover_image_url: url }).eq('id', id)
  return { id, slug, path, url, name: path.slice(id.length + 1) }
}

// The real client, with `parties` updates and/or storage removes wrapped, to stage
// what a host (or the network) does at one exact moment of the run.
function staged(
  real: SupabaseClient,
  hooks: {
    update?: (run: () => Promise<{ data: unknown; error: unknown }>) => Promise<{ data: unknown; error: unknown }>
    beforeRemove?: (paths: string[]) => Promise<void>
  },
): SupabaseClient {
  const pass = <T extends object>(o: T, over: Record<string | symbol, unknown>) =>
    new Proxy(o, {
      get(t, prop, r) {
        if (prop in over) return over[prop]
        const v = Reflect.get(t, prop, r)
        return typeof v === 'function' ? v.bind(t) : v
      },
    })
  return pass(real, {
    from: (table: string) => {
      const b = real.from(table)
      if (table !== 'parties' || !hooks.update) return b
      return pass(b, {
        update: (vals: Record<string, unknown>) => {
          // Record the chain (.eq().eq().select()), run it for real on await.
          const calls: [string, unknown[]][] = []
          const chain: unknown = new Proxy({}, {
            get(_t, prop) {
              if (prop === 'then') {
                return (res: (v: unknown) => void, rej: (e: unknown) => void) => {
                  const run = async () => {
                    let q = real.from('parties').update(vals) as unknown as Record<string, (...a: unknown[]) => unknown>
                    for (const [m, a] of calls) q = q[m](...a) as typeof q
                    return (await (q as unknown as PromiseLike<{ data: unknown; error: unknown }>))
                  }
                  hooks.update!(run).then(res, rej)
                }
              }
              return (...a: unknown[]) => {
                calls.push([String(prop), a])
                return chain
              }
            },
          })
          return chain
        },
      })
    },
    storage: pass(real.storage, {
      from: (bucket: string) => {
        const b = real.storage.from(bucket)
        return pass(b, {
          remove: async (paths: string[]) => {
            await hooks.beforeRemove?.(paths)
            return b.remove(paths)
          },
        })
      },
    }),
  }) as SupabaseClient
}

const coverUrl = async (id: string) =>
  (await sb.from('parties').select('cover_image_url').eq('id', id).single()).data!.cover_image_url as string | null

dbDescribe('cover backfill', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })
  afterEach(() => disarm())
  afterAll(async () => {
    for (const id of created) await deletePartyWithFiles(sb, id)
  })

  it('gives an upcoming legacy cover the full marked set, points the row at it and removes the old file', async () => {
    const p = await legacyParty()
    const [r] = await runCoverBackfill(sb, { apply: true, slug: p.slug })
    expect(r).toMatchObject({ status: 'done', oldPath: p.path, oldRemoved: true })
    if (r.status !== 'done') throw new Error('not done')

    const url = await coverUrl(p.id)
    expect(url).toBe(sb.storage.from(COVER_BUCKET).getPublicUrl(r.newPath).data.publicUrl)
    expect(isMarked(url!)).toBe(true)
    const names = imageObjectPaths(r.newPath, 'cover').map((x) => x.slice(p.id.length + 1)).sort()
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual(names)
    expect(names).toHaveLength(5)

    // The original's bytes are kept (no second lossy encode); the variants are real images.
    const { data: kept } = await sb.storage.from(COVER_BUCKET).download(r.newPath)
    expect((await sharp(Buffer.from(await kept!.arrayBuffer())).metadata()).width).toBe(1800)
    const og = imageObjectPaths(r.newPath, 'cover').find((x) => x.endsWith('.og.jpg'))!
    const { data: ogBlob } = await sb.storage.from(COVER_BUCKET).download(og)
    const ogMeta = await sharp(Buffer.from(await ogBlob!.arrayBuffer())).metadata()
    expect([ogMeta.format, ogMeta.width, ogMeta.height]).toEqual(['jpeg', 1200, 630])

    // Re-running is idempotent: the cover is marked now.
    const again = await runCoverBackfill(sb, { apply: true, slug: p.slug })
    expect(again).toEqual([expect.objectContaining({ status: 'skipped', reason: 'marked' })])
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual(names)
  })

  it('counts a party with no start as upcoming, and one inside the recap grace too', async () => {
    for (const startsAt of [null, new Date(Date.now() - 6 * HOUR).toISOString()]) {
      const p = await legacyParty(startsAt)
      const [r] = await runCoverBackfill(sb, { apply: true, slug: p.slug })
      expect(r.status).toBe('done')
    }
  })

  it('skips a party that is over, and leaves its cover alone', async () => {
    const p = await legacyParty(new Date(Date.now() - 13 * HOUR).toISOString())
    expect(await runCoverBackfill(sb, { apply: true, slug: p.slug })).toEqual([
      { status: 'skipped', slug: p.slug, reason: 'over', oldPath: p.path },
    ])
    expect(await coverUrl(p.id)).toBe(p.url)
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual([p.name])
  })

  it('skips a cover that is already marked', async () => {
    const p = await legacyParty()
    const set = await uploadMarkedSet(sb, COVER_BUCKET, p.id, 'cover', `cover-${randomUUID()}`)
    await sb.from('parties').update({ cover_image_url: set.url }).eq('id', p.id)
    expect(await runCoverBackfill(sb, { apply: true, slug: p.slug })).toEqual([
      expect.objectContaining({ status: 'skipped', reason: 'marked' }),
    ])
    expect(await coverUrl(p.id)).toBe(set.url)
  })

  it('the unscoped listing holds upcoming legacy covers only', async () => {
    const upcoming = await legacyParty()
    const past = await legacyParty(new Date(Date.now() - 13 * HOUR).toISOString())
    const marked = await legacyParty()
    const set = await uploadMarkedSet(sb, COVER_BUCKET, marked.id, 'cover', `cover-${randomUUID()}`)
    await sb.from('parties').update({ cover_image_url: set.url }).eq('id', marked.id)
    const ids = new Set((await listCoverCandidates(sb)).map((c) => c.id))
    expect([ids.has(upcoming.id), ids.has(past.id), ids.has(marked.id)]).toEqual([true, false, false])
  })

  it('a dry run says what it would do and changes nothing', async () => {
    const p = await legacyParty()
    const [r] = await runCoverBackfill(sb, { apply: false, slug: p.slug })
    expect(r).toMatchObject({ status: 'planned', slug: p.slug, oldPath: p.path })
    if (r.status !== 'planned') throw new Error('not planned')
    expect(r.newPath).toMatch(new RegExp(`^${p.id}/cover-[0-9a-f-]{36}\\.r1\\.jpg$`))
    expect(await coverUrl(p.id)).toBe(p.url)
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual([p.name])
  })

  it('takes the new set back and leaves the row and old file when the cover changed meanwhile', async () => {
    const p = await legacyParty()
    const replaced = sb.storage.from(COVER_BUCKET).getPublicUrl(`${p.id}/cover-host-${rnd()}.jpg`).data.publicUrl
    // The host replaces the cover while the set is uploading: the row no longer names
    // the cover the backfill copied.
    const racing = new Proxy(sb, {
      get(target, prop, receiver) {
        if (prop !== 'storage') return Reflect.get(target, prop, receiver)
        return {
          from: (bucket: string) => {
            const b = target.storage.from(bucket)
            return new Proxy(b, {
              get(bt, bprop) {
                if (bprop === 'upload') {
                  return async (...args: Parameters<typeof bt.upload>) => {
                    const res = await bt.upload(...args)
                    if (String(args[0]).endsWith('.r1.jpg')) await target.from('parties').update({ cover_image_url: replaced }).eq('id', p.id)
                    return res
                  }
                }
                const v = Reflect.get(bt, bprop)
                return typeof v === 'function' ? v.bind(bt) : v
              },
            })
          },
        }
      },
    }) as SupabaseClient
    expect(await runCoverBackfill(racing, { apply: true, slug: p.slug })).toEqual([
      { status: 'skipped', slug: p.slug, reason: 'changed', oldPath: p.path },
    ])
    expect(await coverUrl(p.id)).toBe(replaced)
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual([p.name])
  })

  it('leaves nothing new and the row untouched when any upload of the set fails', async () => {
    const p = await legacyParty()
    for (const match of [/\.r1\.jpg$/, /\.r1\.w960\.webp$/, /\.r1\.og\.jpg$/]) {
      Object.assign(faults, { storageUploadMatch: match })
      expect(await runCoverBackfill(faulty(sb), { apply: true, slug: p.slug })).toEqual([
        expect.objectContaining({ status: 'failed', stage: 'upload' }),
      ])
      expect(await coverUrl(p.id)).toBe(p.url)
      expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual([p.name])
    }
  })

  it('still finishes when removing the old file fails, and says so', async () => {
    const p = await legacyParty()
    Object.assign(faults, { storageRemove: true })
    const [r] = await runCoverBackfill(faulty(sb), { apply: true, slug: p.slug })
    expect(r).toMatchObject({ status: 'done', oldRemoved: false })
    expect(isMarked((await coverUrl(p.id))!)).toBe(true)
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toHaveLength(6)
  })

  // The script itself (it loads the TypeScript core through its resolve hook): a dry
  // run prints the plan and changes nothing; --apply does the work; a second run skips.
  it('the script runs end to end: dry run, apply, re-run', async () => {
    const p = await legacyParty()
    const script = fileURLToPath(new globalThis.URL('../../scripts/backfill-image-variants.mjs', import.meta.url))
    const run = (...args: string[]) => promisify(execFile)(process.execPath, [script, '--slug', p.slug, ...args], { env: process.env })

    const dry = await run()
    expect(dry.stdout).toMatch(/^DRY RUN/)
    expect(dry.stdout).toContain(`would move  ${p.slug}: ${p.path} -> ${p.id}/cover-`)
    expect(await coverUrl(p.id)).toBe(p.url)
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual([p.name])

    const applied = await run('--apply')
    expect(applied.stdout).toContain(`done        ${p.slug}: ${p.path} -> `)
    expect(isMarked((await coverUrl(p.id))!)).toBe(true)
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toHaveLength(5)

    expect((await run('--apply')).stdout).toContain(`skipped     ${p.slug}: marked`)
  }, 30_000)

  it('re-cleans a raw legacy original the first cover uploads stored (EXIF + rotation, PNG, oversize)', async () => {
    const rotated = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#3366ff' } })
      .jpeg()
      .withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'secret-gps-stand-in' } } })
      .toBuffer()
    const png = await sharp({ create: { width: 900, height: 600, channels: 4, background: '#22cc8800' } }).png().toBuffer()
    const huge = await sharp({ create: { width: 3600, height: 2400, channels: 3, background: '#ff3366' } }).jpeg().toBuffer()
    const cases = [
      { file: { bytes: rotated }, size: [800, 1200] },
      { file: { bytes: png, ext: 'png', contentType: 'image/png' }, size: [900, 600] },
      { file: { bytes: huge }, size: [2400, 1600] },
    ]
    for (const { file, size } of cases) {
      const p = await legacyParty(undefined, file)
      const [r] = await runCoverBackfill(sb, { apply: true, slug: p.slug })
      expect(r).toMatchObject({ status: 'done', oldRemoved: true })
      if (r.status !== 'done') throw new Error('not done')
      const { data } = await sb.storage.from(COVER_BUCKET).download(r.newPath)
      const m = await sharp(Buffer.from(await data!.arrayBuffer())).metadata()
      expect([m.format, m.width, m.height, m.exif, m.orientation ?? 1]).toEqual(['jpeg', ...size, undefined, 1])
      expect(await folderNames(sb, COVER_BUCKET, p.id)).toHaveLength(5)
    }
  })

  it('refuses a raw legacy original that is not really an image (an SVG stored as PNG) and keeps the legacy cover', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>')
    const p = await legacyParty(undefined, { bytes: svg, ext: 'png', contentType: 'image/png' })
    const [r] = await runCoverBackfill(sb, { apply: true, slug: p.slug })
    expect(r).toMatchObject({ status: 'failed', stage: 'image' })
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual([p.name])
    const { data } = await sb.from('parties').select('cover_image_url').eq('id', p.id).single()
    expect(data?.cover_image_url).toBe(p.url)
  })

  it('skips a cover outside its own party folder, touching neither file', async () => {
    const other = await legacyParty()
    const p = await legacyParty()
    await sb.from('parties').update({ cover_image_url: other.url }).eq('id', p.id)
    expect(await runCoverBackfill(sb, { apply: true, slug: p.slug })).toEqual([
      { status: 'skipped', slug: p.slug, reason: 'not_ours', oldPath: other.path },
    ])
    await sb.from('parties').update({ cover_image_url: 'https://images.example.com/x.jpg' }).eq('id', p.id)
    expect(await runCoverBackfill(sb, { apply: true, slug: p.slug })).toEqual([
      { status: 'skipped', slug: p.slug, reason: 'not_ours', oldPath: null },
    ])
    expect(await folderNames(sb, COVER_BUCKET, other.id)).toEqual([other.name])
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual([p.name])
  })

  it('an update that errors but committed is carried through, never undone', async () => {
    const p = await legacyParty()
    const lost = staged(sb, { update: async (run) => (await run(), { data: null, error: { message: 'fetch failed' } }) })
    const [r] = await runCoverBackfill(lost, { apply: true, slug: p.slug })
    expect(r).toMatchObject({ status: 'done', oldRemoved: true })
    if (r.status !== 'done') throw new Error('not done')
    expect(await coverUrl(p.id)).toBe(sb.storage.from(COVER_BUCKET).getPublicUrl(r.newPath).data.publicUrl)
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toHaveLength(5)
  })

  it('an update that errors without committing takes the new set back', async () => {
    const p = await legacyParty()
    const refused = staged(sb, { update: async () => ({ data: null, error: { message: 'fetch failed' } }) })
    expect(await runCoverBackfill(refused, { apply: true, slug: p.slug })).toEqual([
      { status: 'failed', slug: p.slug, stage: 'row', error: 'fetch failed' },
    ])
    expect(await coverUrl(p.id)).toBe(p.url)
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual([p.name])
  })

  it('keeps the new set (and says so) when the row cannot be read back after an error', async () => {
    const p = await legacyParty()
    // The update errors without committing, and every read of the row after it fails.
    const blind = staged(faulty(sb), {
      update: async () => {
        Object.assign(faults, { table: 'parties' })
        return { data: null, error: { message: 'fetch failed' } }
      },
    })
    const [r] = await runCoverBackfill(blind, { apply: true, slug: p.slug })
    disarm()
    expect(r).toMatchObject({ status: 'failed', stage: 'row', error: 'fetch failed', leftover: expect.stringContaining('kept') })
    expect(await coverUrl(p.id)).toBe(p.url)
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toHaveLength(6) // old file + the kept set
  })

  it('takes the new set back when a host edit lands after the update', async () => {
    const p = await legacyParty()
    const hostsCover = sb.storage.from(COVER_BUCKET).getPublicUrl(`${p.id}/cover-host-${rnd()}.jpg`).data.publicUrl
    // setCover read the old URL before the backfill's update and writes unconditionally
    // after it: here, just before the backfill removes the old file.
    let raced = false
    const racing = staged(sb, {
      beforeRemove: async (paths) => {
        if (!raced && paths.includes(p.path)) {
          raced = true
          await sb.from('parties').update({ cover_image_url: hostsCover }).eq('id', p.id)
        }
      },
    })
    expect(await runCoverBackfill(racing, { apply: true, slug: p.slug })).toEqual([
      { status: 'skipped', slug: p.slug, reason: 'changed', oldPath: p.path },
    ])
    expect(await coverUrl(p.id)).toBe(hostsCover)
    expect(await folderNames(sb, COVER_BUCKET, p.id)).toEqual([]) // new set taken back; old file was the host's to remove
  })

  it('a dry run reports a missing old file instead of "would move"', async () => {
    const p = await legacyParty()
    await sb.storage.from(COVER_BUCKET).remove([p.path])
    expect(await runCoverBackfill(sb, { apply: false, slug: p.slug })).toEqual([
      { status: 'failed', slug: p.slug, stage: 'download', error: 'the old file is missing' },
    ])
  })

  it('the script refuses --apply against a non-local database without --remote, and a flag as a slug', async () => {
    const script = fileURLToPath(new globalThis.URL('../../scripts/backfill-image-variants.mjs', import.meta.url))
    const run = (env: NodeJS.ProcessEnv, ...args: string[]) =>
      promisify(execFile)(process.execPath, [script, ...args], { env }).then(
        () => ({ code: 0, stderr: '' }),
        (e: { code: number; stderr: string }) => ({ code: e.code, stderr: e.stderr }),
      )
    const remote = { ...process.env, SUPABASE_URL: 'https://project.example.invalid', SUPABASE_SECRET_KEY: 'x' }
    const r = await run(remote, '--apply')
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('refusing --apply against project.example.invalid')
    const s = await run(process.env, '--slug', '--apply')
    expect(s.code).toBe(2)
    expect(s.stderr).toContain('--slug needs a slug')
  })
})
