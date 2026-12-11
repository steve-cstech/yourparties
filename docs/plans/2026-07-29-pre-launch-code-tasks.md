# Pre-Launch Code Tasks Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Close the five remaining *code* gaps that block a public launch of YourParties — the billable-endpoint wallet-drain guard, host photo moderation, party deletion, reminder double-send, and legal pages.

**Architecture:** Every task follows the existing choke-point pattern: writes live in `'use server'` actions under `src/actions/`, each action re-derives `party_id` server-side from the capability in the URL (`guest_slug` / `host_token`) and scopes every query with `.eq('party_id', partyId)`. Host actions go through the existing `guard()` helper in [src/actions/host.ts](../../src/actions/host.ts) and end with `revalidateHost()`. No new architectural concepts are introduced — Tasks 2 and 3 are new actions in an existing file; Task 4 is a new table plus a script change; Tasks 1 and 5 are additive.

**Tech Stack:** Next.js 15 (App Router, Server Components + Server Actions), React 19, TypeScript, Supabase (Postgres, accessed server-side only via the secret key), zod, Vitest.

**Out of scope (these are ops tasks, not code):** provisioning Upstash Redis, creating the production Supabase project, Vercel deploy, DNS, Resend domain verification, the Spotify quota-extension request. Task 1 makes the Upstash gap *fail safely* but does not provision it.

---

## Conventions you must follow

Read these before Task 1. They are not optional; the codebase is consistent about them and a review will bounce work that isn't.

1. **Never trust a client-supplied `party_id`.** Resolve it from the slug/token, then scope every query with `.eq('party_id', partyId)`. A `photo_id` from the client is only ever used *together with* the derived `party_id` — that pairing is what blocks cross-party IDOR.
2. **`supabaseServer()` uses the secret key and bypasses RLS by design.** The database will *not* stop you from deleting the wrong row. Your `.eq()` scoping is the only authorization.
3. **Raw guest tokens never cross to the client.** View-models expose only a `mine` boolean (see the mappers in `loadGuestData`).
4. **Migrations are strictly ordered.** The next free number is `0009`. Never edit an applied migration.
5. **Run `npm run typecheck` before every commit.** It is fast and it is the only thing checking the Server Component / Client Component boundary.
6. **Integration tests need Docker.** `npx supabase start` must be running or they self-skip / fail with `TypeError: fetch failed`. That failure mode is environmental, not a code defect.

---

## Task 1: Fail closed when the durable rate limiter is missing

**Why:** `/api/assist` is an unauthenticated, *billable* Anthropic endpoint. Its per-IP limiter falls back to an in-memory Map ([src/lib/rate-limit.ts](../../src/lib/rate-limit.ts)) that resets on every serverless cold start, and the global daily ceiling in [route.ts](../../src/app/api/assist/route.ts) returns `true` (allow) when Redis isn't configured. So on Vercel without `UPSTASH_REDIS_REST_URL`/`_TOKEN`, there is effectively **no cap at all**. Today that safety depends on a human remembering a deploy-checklist item. This task makes it structural.

The fix goes in `aiAssistEnabled()` because both call sites already use it: [create/page.tsx](../../src/app/create/page.tsx) uses it to decide whether to render the assistant or the static form, and `route.ts` uses it to 503. One change, both doors.

**Files:**
- Modify: `src/lib/anthropic.ts`
- Modify: `.env.example`
- Test: `test/unit/ai-guard.test.ts` (create)

**Step 1: Write the failing test**

Create `test/unit/ai-guard.test.ts`:

```ts
import { describe, it, expect, afterEach, vi } from 'vitest'
import { aiAssistEnabled, assistLimiterReady } from '@/lib/anthropic'

// vi.stubEnv is scoped per-test; unstub everything afterwards so ordering can't leak.
afterEach(() => vi.unstubAllEnvs())

describe('assistLimiterReady', () => {
  it('is true outside production even with no Redis configured (local dev)', () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    expect(assistLimiterReady()).toBe(true)
  })

  it('is false in production when Redis is not configured', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    expect(assistLimiterReady()).toBe(false)
  })

  it('is false in production when only one of the two Redis vars is set', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://x.upstash.io')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    expect(assistLimiterReady()).toBe(false)
  })

  it('is true in production when both Redis vars are set', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://x.upstash.io')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'tok')
    expect(assistLimiterReady()).toBe(true)
  })
})

describe('aiAssistEnabled', () => {
  it('is false in production without a durable limiter, even with an API key', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test')
    vi.stubEnv('AI_ASSIST_DISABLED', '')
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    expect(aiAssistEnabled()).toBe(false)
  })

  it('is true in production with an API key AND a durable limiter', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test')
    vi.stubEnv('AI_ASSIST_DISABLED', '')
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://x.upstash.io')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'tok')
    expect(aiAssistEnabled()).toBe(true)
  })

  it('still respects the kill-switch when everything else is configured', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test')
    vi.stubEnv('AI_ASSIST_DISABLED', '1')
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://x.upstash.io')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'tok')
    expect(aiAssistEnabled()).toBe(false)
  })

  it('is false with no API key regardless of limiter state', () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    expect(aiAssistEnabled()).toBe(false)
  })
})
```

**Step 2: Run the test to verify it fails**

Run: `npx vitest run test/unit/ai-guard.test.ts`

Expected: FAIL — `assistLimiterReady` is not exported from `@/lib/anthropic` (TypeScript/import error), and the production-without-Redis case returns `true`.

**Step 3: Implement**

In `src/lib/anthropic.ts`, replace the existing `aiAssistEnabled` function with:

```ts
// True when a DURABLE (Redis-backed) rate limiter is configured.
//
// /api/assist is unauthenticated and billable. Its per-IP limiter falls back to an
// in-memory Map that resets on every serverless cold start, and the global daily
// ceiling is a no-op without Redis — so in production, "no Redis" means "no cap".
// Rather than leave that to a deploy-checklist item, fail closed: the assistant is
// simply not offered, and /create serves the static form. Non-production is exempt
// so local dev and LAN dogfooding are unaffected.
export function assistLimiterReady(): boolean {
  if (process.env.NODE_ENV !== 'production') return true
  return !!process.env.UPSTASH_REDIS_REST_URL && !!process.env.UPSTASH_REDIS_REST_TOKEN
}

// True when the assistant should be offered at all. Read by BOTH /create (which
// falls back to the static form) and /api/assist (which 503s) — one gate, two doors.
export function aiAssistEnabled(): boolean {
  return (
    !!process.env.ANTHROPIC_API_KEY &&
    process.env.AI_ASSIST_DISABLED !== '1' &&
    assistLimiterReady()
  )
}
```

**Step 4: Run the test to verify it passes**

Run: `npx vitest run test/unit/ai-guard.test.ts`
Expected: PASS (8 tests)

Then run the whole unit suite to be sure nothing regressed:

Run: `npx vitest run test/unit`
Expected: PASS

**Step 5: Update `.env.example`**

In `.env.example`, replace the two commented-out Upstash lines with uncommented placeholders and a sharper warning:

```bash
# Durable rate limit + global spend backstop for the billable /api/assist endpoint.
# Provision Upstash Redis (Vercel Marketplace → Storage). REQUIRED IN PRODUCTION:
# without BOTH of these, aiAssistEnabled() returns false, /api/assist returns 503,
# and /create serves the static form. This is deliberate — see src/lib/anthropic.ts.
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=
```

**Step 6: Verify the typecheck and commit**

```bash
npm run typecheck
git add src/lib/anthropic.ts .env.example test/unit/ai-guard.test.ts
git commit -m "feat: fail closed when the durable AI rate limiter is unconfigured in production"
```

---

## Task 2: Host photo moderation

**Why:** The photo wall is public UGC on a shareable link, and the host — the person whose party it is — currently cannot remove anything. [deletePhoto](../../src/actions/photos.ts) refuses unless `row.guest_token === token`, and there is no photo UI anywhere in `HostAdmin.tsx`. Note that [0006_photos.sql](../../supabase/migrations/0006_photos.sql) already documents the intent in a column comment — *"guest_token text, -- owner can delete own; host can delete any"* — so this is finishing a designed feature, not adding one.

**Files:**
- Modify: `src/actions/host.ts` (add `hostDeletePhoto`)
- Modify: `src/app/p/[slug]/host/[hostToken]/page.tsx` (load photos, pass them down)
- Modify: `src/components/HostAdmin.tsx` (new prop + new card)
- Modify: `vitest.config.ts` (alias `next/cache`)
- Create: `test/stubs/next-cache.ts`
- Test: `test/integration/db.test.ts` (append a describe block)

### Step 1: Add the `next/cache` test stub

`hostDeletePhoto` calls `revalidatePath`, which throws outside a Next request scope. The existing suite already neutralises `server-only` and `next/headers` this way; this is the same isolation plumbing, and no test asserts on it.

Create `test/stubs/next-cache.ts`:

```ts
// Test stub for next/cache (aliased in vitest.config.ts). revalidatePath requires a
// Next request scope, which the test runner doesn't have. Isolation plumbing only —
// no test asserts on it; behavior is tested against real code / real Supabase.
export const revalidatePath = (..._a: unknown[]) => {}
export const revalidateTag = (..._a: unknown[]) => {}
```

In `vitest.config.ts`, add one line to the `alias` block, directly after the `next/headers` line:

```ts
      'next/cache': fileURLToPath(new URL('./test/stubs/next-cache.ts', import.meta.url)),
```

### Step 2: Write the failing integration test

Append to the end of `test/integration/db.test.ts`:

```ts
dbDescribe('hostDeletePhoto — host can remove any guest photo, scoped to the party', () => {
  it('lets the host delete a photo they did not upload', async () => {
    const { hostDeletePhoto } = await import('@/actions/host')
    const slug = 'it' + rnd(8)
    const hostToken = 'h' + rnd(24)
    const { data: party } = await sb
      .from('parties')
      .insert({ guest_slug: slug, host_token: hostToken, title: 'IT' })
      .select('id')
      .single()

    // A guest photo owned by someone else's token, with a non-storage URL so the
    // storage cleanup is a no-op (bucketPathFromUrl returns null).
    const { data: photo } = await sb
      .from('photos')
      .insert({
        party_id: party.id,
        guest_token: 'g' + rnd(12),
        added_by_name: 'Someone Else',
        image_url: 'https://example.com/not-in-a-bucket.jpg',
      })
      .select('id')
      .single()

    const fd = new FormData()
    fd.set('slug', slug)
    fd.set('host_token', hostToken)
    fd.set('photo_id', photo.id)
    expect(await hostDeletePhoto(fd)).toEqual({ ok: true })

    const { data: after } = await sb.from('photos').select('id').eq('id', photo.id).maybeSingle()
    expect(after).toBeNull()
  })

  it('refuses a wrong host_token', async () => {
    const { hostDeletePhoto } = await import('@/actions/host')
    const slug = 'it' + rnd(8)
    const { data: party } = await sb
      .from('parties')
      .insert({ guest_slug: slug, host_token: 'h' + rnd(24), title: 'IT' })
      .select('id')
      .single()
    const { data: photo } = await sb
      .from('photos')
      .insert({ party_id: party.id, image_url: 'https://example.com/x.jpg' })
      .select('id')
      .single()

    const fd = new FormData()
    fd.set('slug', slug)
    fd.set('host_token', 'h' + rnd(24)) // not this party's token
    fd.set('photo_id', photo.id)
    expect(await hostDeletePhoto(fd)).toMatchObject({ ok: false })

    const { data: after } = await sb.from('photos').select('id').eq('id', photo.id).maybeSingle()
    expect(after).not.toBeNull() // still there
  })

  it('cannot delete a photo belonging to a DIFFERENT party (IDOR guard)', async () => {
    const { hostDeletePhoto } = await import('@/actions/host')
    const slugA = 'it' + rnd(8)
    const tokenA = 'h' + rnd(24)
    const { data: partyA } = await sb
      .from('parties')
      .insert({ guest_slug: slugA, host_token: tokenA, title: 'A' })
      .select('id')
      .single()
    const { data: partyB } = await sb
      .from('parties')
      .insert({ guest_slug: 'it' + rnd(8), host_token: 'h' + rnd(24), title: 'B' })
      .select('id')
      .single()
    const { data: photoB } = await sb
      .from('photos')
      .insert({ party_id: partyB.id, image_url: 'https://example.com/b.jpg' })
      .select('id')
      .single()

    // Host A presents THEIR valid capability but B's photo id.
    const fd = new FormData()
    fd.set('slug', slugA)
    fd.set('host_token', tokenA)
    fd.set('photo_id', photoB.id)
    expect(await hostDeletePhoto(fd)).toMatchObject({ ok: false })

    const { data: after } = await sb.from('photos').select('id').eq('id', photoB.id).maybeSingle()
    expect(after).not.toBeNull() // B's photo survives
  })
})
```

**Run it to verify it fails**

Run: `npx supabase start` (if not already up), then `npx vitest run test/integration/db.test.ts -t hostDeletePhoto`
Expected: FAIL — `hostDeletePhoto` is not exported from `@/actions/host`.

### Step 3: Implement the action

In `src/actions/host.ts`, add the bucket constant next to the existing `COVER_BUCKET` declaration:

```ts
const PHOTO_BUCKET = 'party-photos'
```

Then append this action to the end of the file:

```ts
// Host takedown for the guest photo wall. The guest-facing deletePhoto only lets an
// uploader remove their own; the host owns the party and must be able to remove
// anything on it (0006_photos.sql documents exactly this: "owner can delete own;
// host can delete any"). Same choke point as every other host action — party_id is
// derived from the verified host_token, and the client's photo_id is only ever used
// together with it, which is what blocks cross-party deletion.
export async function hostDeletePhoto(fd: FormData): Promise<ActionResult> {
  const g = await guard(fd)
  if (!g.ok) return g
  const photoId = fd.get('photo_id')?.toString()
  if (!photoId) return { ok: false, error: 'Invalid input' }

  const sb = supabaseServer()
  // Read the row first (scoped) so we can clean up the storage object after the
  // row delete succeeds. A missing row is a no-op success from the host's point of
  // view — the photo is gone either way.
  const { data: row } = await sb
    .from('photos')
    .select('image_url')
    .eq('id', photoId)
    .eq('party_id', g.partyId)
    .maybeSingle()
  if (!row) return { ok: false, error: 'Not found' }

  const { error } = await sb.from('photos').delete().eq('id', photoId).eq('party_id', g.partyId)
  if (error) return { ok: false, error: error.message }

  // Storage objects don't cascade with the row — remove the file too. Best-effort:
  // an orphaned object is untidy, not a failure the host can act on.
  const path = bucketPathFromUrl((row as { image_url: string }).image_url, PHOTO_BUCKET)
  if (path) await sb.storage.from(PHOTO_BUCKET).remove([path])

  revalidateHost(g.slug, g.hostToken)
  return { ok: true }
}
```

**Run the test to verify it passes**

Run: `npx vitest run test/integration/db.test.ts -t hostDeletePhoto`
Expected: PASS (3 tests)

### Step 4: Load photos on the host page

In `src/app/p/[slug]/host/[hostToken]/page.tsx`:

Change the `parties` import line to include `getPhotos`:

```ts
import { verifyHostBySlug, loadGuestData, getPhotos } from '@/lib/parties'
```

After the `const { data } = loaded` line, add:

```ts
  // `mine` is meaningless for the host (they can delete any photo), so pass a null
  // token — every PhotoView comes back with mine: false and the host UI ignores it.
  const photos = await getPhotos(party.id, null)
```

Add the prop to the `<HostAdmin ... />` call, next to `songs={data.songs}`:

```tsx
        photos={photos}
```

### Step 5: Add the host UI

In `src/components/HostAdmin.tsx`:

Add `hostDeletePhoto` to the existing import list from `@/actions/host` (after `hostDeleteRsvp`).

Add `PhotoView` to the existing type import from `@/lib/types`.

Add to the `Props` interface, after `songs: SongView[]`:

```ts
  photos: PhotoView[]
```

Add `photos` to the destructured component parameters alongside `songs`.

Then add this card to the right-hand column, immediately **before** the `<section className="card danger">` Danger zone block:

```tsx
          <section className="card">
            <h2 className="card__title">Guest photos</h2>
            {photos.length === 0 ? (
              <p className="muted" style={{ marginTop: 0 }}>
                No photos yet — they appear here as guests add them to the recap.
              </p>
            ) : (
              <>
                <p className="hint" style={{ marginTop: 0 }}>
                  {photos.length} photo{photos.length === 1 ? '' : 's'} on your party page. You can
                  remove any of them.
                </p>
                <ul className="host-photos">
                  {photos.map((p) => (
                    <li key={p.id} className="host-photos__item">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.image_url} alt={p.added_by_name ? `Photo by ${p.added_by_name}` : 'Guest photo'} />
                      <span className="host-photos__by">{p.added_by_name ?? 'Guest'}</span>
                      <button
                        type="button"
                        className="host-photos__x"
                        disabled={pending}
                        aria-label={`Remove photo by ${p.added_by_name ?? 'guest'}`}
                        onClick={() => {
                          if (!confirm('Remove this photo? This cannot be undone.')) return
                          const fd = new FormData()
                          fd.set('slug', slug)
                          fd.set('host_token', hostToken)
                          fd.set('photo_id', p.id)
                          run(() => hostDeletePhoto(fd))
                        }}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
```

> **Before you write this:** open `HostAdmin.tsx` and find how the other delete buttons (`hostDeleteSong`, `hostDeleteRsvp`) dispatch their actions — there is an existing helper wrapping `startTransition` plus error state. Use **that** helper rather than the `run(...)` placeholder above, and match its exact name and signature. Do not introduce a second dispatch pattern.

Add to the end of `src/app/globals.css`:

```css
/* Host photo moderation grid (host dashboard). */
.host-photos {
  list-style: none; margin: 12px 0 0; padding: 0;
  display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 8px;
}
.host-photos__item { position: relative; }
.host-photos__item img {
  width: 100%; aspect-ratio: 1; object-fit: cover;
  border-radius: var(--r-sm, 8px); border: 1px solid var(--line); display: block;
}
.host-photos__by {
  display: block; font-size: 0.72rem; color: var(--muted);
  margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.host-photos__x {
  position: absolute; top: 4px; right: 4px; width: 22px; height: 22px;
  border-radius: 50%; border: none; cursor: pointer; line-height: 1;
  background: rgba(0, 0, 0, 0.62); color: #fff; font-size: 15px;
}
.host-photos__x:disabled { opacity: 0.5; cursor: default; }
```

**Step 6: Verify and commit**

```bash
npm run typecheck
npx vitest run
npm run build
git add src/actions/host.ts "src/app/p/[slug]/host/[hostToken]/page.tsx" src/components/HostAdmin.tsx src/app/globals.css vitest.config.ts test/stubs/next-cache.ts test/integration/db.test.ts
git commit -m "feat: host can remove any photo from the guest photo wall"
```

Then check it by hand: `npm run dev`, seed a party (`node --env-file=.env.local scripts/seed-party.mjs`), add a photo as a guest at `/p/<slug>`, then open the host dashboard and remove it. Confirm it disappears from the guest page too (that's `revalidateHost` doing its job).

---

## Task 3: Delete a party (host-facing erasure)

**Why:** `HostAdmin.tsx` already ships a Danger zone whose button is `disabled` with the copy *"This isn't available yet — get in touch if you need a party removed."* That is a manual support burden and, once you're storing guest names, reminder emails and guest photos, a GDPR erasure path you can't service at scale.

**Deliberate decision — `events` rows are NOT deleted.** [CLAUDE.md](../../CLAUDE.md) states the `events` table is append-only with no FKs *specifically* so deleting a party never erases funnel history, and viral-attribution edges use `ON DELETE SET NULL` rather than cascade. Events carry an opaque random `guest_token` and no name, email or free text, so retaining them does not retain personal data. Deleting them would destroy the north-star metric. Keep the behaviour and keep this reasoning in the code comment.

Everything else does cascade: `items`, `claims`, `rsvps`, `songs` and `photos` all declare `on delete cascade` on `party_id` ([0001_init.sql](../../supabase/migrations/0001_init.sql), [0006_photos.sql](../../supabase/migrations/0006_photos.sql)). **Storage objects do not** — the cover image and every photo file must be removed explicitly, and must be collected *before* the row delete, because afterwards the URLs are gone.

**Files:**
- Modify: `src/actions/host.ts` (add `hostDeleteParty`)
- Modify: `src/components/HostAdmin.tsx` (replace the disabled Danger zone)
- Modify: `src/app/globals.css`
- Test: `test/integration/db.test.ts` (append a describe block)

**Step 1: Write the failing test**

Append to `test/integration/db.test.ts`:

```ts
dbDescribe('hostDeleteParty — cascades children, preserves funnel events', () => {
  it('deletes the party and all its children, and refuses a wrong token', async () => {
    const { hostDeleteParty } = await import('@/actions/host')
    const slug = 'it' + rnd(8)
    const hostToken = 'h' + rnd(24)
    const { data: party } = await sb
      .from('parties')
      .insert({ guest_slug: slug, host_token: hostToken, title: 'Doomed' })
      .select('id')
      .single()

    const itemId = await makeItem(party.id, 3)
    await claim(itemId, party.id, 1)
    await sb.from('songs').insert({ party_id: party.id, title: 'Song', guest_token: 'g' + rnd(8) })
    await sb.from('rsvps').insert({ party_id: party.id, guest_token: 'g' + rnd(8), guest_name: 'G', status: 'yes', party_size: 1 })
    await sb.from('photos').insert({ party_id: party.id, image_url: 'https://example.com/x.jpg' })
    await sb.from('events').insert({ name: 'party_created', party_id: party.id, props: {} })

    // Wrong token first — must not delete anything.
    const bad = new FormData()
    bad.set('slug', slug)
    bad.set('host_token', 'h' + rnd(24))
    expect(await hostDeleteParty(bad)).toMatchObject({ ok: false })
    const { data: stillThere } = await sb.from('parties').select('id').eq('id', party.id).maybeSingle()
    expect(stillThere).not.toBeNull()

    // Correct token — party and children go.
    const fd = new FormData()
    fd.set('slug', slug)
    fd.set('host_token', hostToken)
    expect(await hostDeleteParty(fd)).toEqual({ ok: true })

    const { data: gone } = await sb.from('parties').select('id').eq('id', party.id).maybeSingle()
    expect(gone).toBeNull()

    for (const table of ['items', 'claims', 'rsvps', 'songs', 'photos']) {
      const { count } = await sb.from(table).select('id', { count: 'exact', head: true }).eq('party_id', party.id)
      expect(count ?? 0).toBe(0)
    }

    // Funnel history survives by design (events has no FK to parties).
    const { count: eventCount } = await sb
      .from('events')
      .select('id', { count: 'exact', head: true })
      .eq('party_id', party.id)
    expect(eventCount).toBeGreaterThan(0)
  })
})
```

**Step 2: Run it to verify it fails**

Run: `npx vitest run test/integration/db.test.ts -t hostDeleteParty`
Expected: FAIL — `hostDeleteParty` is not exported.

**Step 3: Implement**

Append to `src/actions/host.ts`:

```ts
// Permanent party deletion — the host's own erasure path (and how we service a
// GDPR request without a support ticket).
//
// items / claims / rsvps / songs / photos all cascade off parties.id, so the single
// row delete takes the whole tree. Storage objects do NOT cascade, so the cover and
// every photo file are collected BEFORE the delete (afterwards the URLs are gone)
// and removed afterwards, best-effort.
//
// `events` rows are deliberately KEPT. The table is append-only with no FKs exactly
// so deleting a party never erases its funnel history, and attribution edges use ON
// DELETE SET NULL rather than cascade. Events carry an opaque random guest_token and
// no name, email or free text — retaining them retains no personal data, while
// deleting them would silently corrupt the north-star metric.
export async function hostDeleteParty(fd: FormData): Promise<ActionResult> {
  const g = await guard(fd)
  if (!g.ok) return g
  const sb = supabaseServer()

  // Collect storage paths first — after the row delete these URLs are unreachable.
  const { data: party } = await sb
    .from('parties')
    .select('cover_image_url')
    .eq('id', g.partyId)
    .maybeSingle()
  const { data: photos } = await sb.from('photos').select('image_url').eq('party_id', g.partyId)

  const coverPath = bucketPathFromUrl(
    (party as { cover_image_url: string | null } | null)?.cover_image_url ?? '',
    COVER_BUCKET,
  )
  const photoPaths = ((photos ?? []) as { image_url: string }[])
    .map((p) => bucketPathFromUrl(p.image_url, PHOTO_BUCKET))
    .filter((p): p is string => !!p)

  const { error } = await sb.from('parties').delete().eq('id', g.partyId)
  if (error) return { ok: false, error: error.message }

  // Best-effort file cleanup. Orphaned objects are untidy, not something the host
  // can act on — the party is already gone.
  if (coverPath) await sb.storage.from(COVER_BUCKET).remove([coverPath])
  if (photoPaths.length) await sb.storage.from(PHOTO_BUCKET).remove(photoPaths)

  revalidatePath(`/p/${g.slug}`)
  return { ok: true }
}
```

**Step 4: Run the test to verify it passes**

Run: `npx vitest run test/integration/db.test.ts -t hostDeleteParty`
Expected: PASS

### Step 5: Replace the Danger zone UI

The confirmation must be typed, not a single click — this is irreversible and the host link is often opened on a phone.

In `src/components/HostAdmin.tsx`, add `hostDeleteParty` to the `@/actions/host` import list, and add this state near the other `useState` declarations:

```tsx
  const [confirmText, setConfirmText] = useState('')
```

Replace the existing `<section className="card danger">…</section>` block entirely with:

```tsx
          <section className="card danger">
            <h2 className="card__title">Delete this party</h2>
            <p className="muted" style={{ marginTop: 0 }}>
              Permanently removes the party page, every RSVP, claim, song and photo, and the
              guest link stops working. This cannot be undone.
            </p>
            <label className="label" htmlFor="confirm-delete">
              Type <strong>DELETE</strong> to confirm
            </label>
            <input
              id="confirm-delete"
              className="input"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              autoComplete="off"
              placeholder="DELETE"
            />
            <button
              className="btn btn-ghost btn-block"
              type="button"
              disabled={pending || confirmText !== 'DELETE'}
              style={{ marginTop: 10 }}
              onClick={() => {
                const fd = new FormData()
                fd.set('slug', slug)
                fd.set('host_token', hostToken)
                run(async () => {
                  const res = await hostDeleteParty(fd)
                  if (res.ok) window.location.href = '/'
                  return res
                })
              }}
            >
              Delete party permanently
            </button>
          </section>
```

> Same note as Task 2: use the file's existing action-dispatch helper in place of `run(...)`, and match how sibling buttons surface `res.error`. The redirect is done client-side with `window.location.href` rather than a server `redirect()` because the action returns `ActionResult` like every other host action — keep that shape consistent.

**Step 6: Verify and commit**

```bash
npm run typecheck
npx vitest run
npm run build
git add src/actions/host.ts src/components/HostAdmin.tsx test/integration/db.test.ts
git commit -m "feat: host can permanently delete a party (funnel events retained by design)"
```

Then check by hand: seed a party, upload a cover and a guest photo, delete the party from the host dashboard, and confirm `/p/<slug>` 404s. Run `node --env-file=.env.local scripts/inspect.mjs <slug>` and confirm the funnel events are still there.

---

## Task 4: Stop the reminder job double-sending

**Why:** [scripts/send-reminders.mjs](../../scripts/send-reminders.mjs) carries its own warning: *"there is no per-row 'sent' flag yet, so a same-day re-run can double-send."* It's about to go on a cron, where retries and overlapping runs are normal. Emailing a guest the same reminder twice is the fastest way to get a new sending domain marked as spam.

The dedupe key is `(rsvp_id, kind)` — a guest gets at most one reminder and one recap per party, enforced by a unique constraint so two concurrent runs can't both win.

**Files:**
- Create: `supabase/migrations/0009_reminder_log.sql`
- Modify: `scripts/send-reminders.mjs`

**Step 1: Write the migration**

Create `supabase/migrations/0009_reminder_log.sql`:

```sql
-- 0009_reminder_log.sql — one row per email actually sent, so the daily reminder
-- cron is idempotent. Without this a retry or an overlapping run re-emails every
-- guest (see the warning at the top of scripts/send-reminders.mjs).
--
-- The unique constraint IS the guard: the sender inserts BEFORE it sends and treats
-- a duplicate-key error as "someone else already sent this", so two concurrent runs
-- can't both win the race. Cascades with the party like every other child table.

create table public.reminder_sends (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  party_id    uuid not null references public.parties(id) on delete cascade,
  rsvp_id     uuid not null references public.rsvps(id)   on delete cascade,
  kind        text not null check (kind in ('reminder', 'recap')),
  unique (rsvp_id, kind)
);
create index reminder_sends_party_id_idx on public.reminder_sends (party_id);

alter table public.reminder_sends enable row level security; -- no policies => default-deny

-- New table: the schema-wide grant in 0001 only covered tables that existed then.
grant select, insert, update, delete on public.reminder_sends to service_role;
```

**Step 2: Apply and verify the migration**

```bash
npx supabase db reset      # re-applies 0001..0009 from scratch
```

Expected: completes with no error and lists `0009_reminder_log.sql` among the applied migrations.

Verify the table exists and default-deny is on:

```bash
npx supabase db reset >/dev/null && npx vitest run test/integration/db.test.ts
```
Expected: PASS (the existing RLS default-deny test still passes; nothing regressed).

**Step 3: Make the script claim-before-send**

In `scripts/send-reminders.mjs`:

Delete the four-line `NOTE: there is no per-row "sent" flag yet…` comment from the header block — it's about to be untrue.

Change the `rsvps` select to also fetch `id` (needed as the dedupe key):

```js
  const { data: rsvps } = await sb
    .from('rsvps')
    .select('id, guest_token, guest_name, reminder_email, status')
    .eq('party_id', party.id)
    .not('reminder_email', 'is', null)
    .in('status', statuses)
```

Add this helper just above the `const now = Date.now()` line:

```js
const KIND = recapMode ? 'recap' : 'reminder'

// Claim the right to send BEFORE sending. The unique (rsvp_id, kind) constraint means
// exactly one caller wins; a duplicate-key error (23505) means someone already sent it.
// Claiming first (rather than logging after) is the safe direction: a crash mid-send
// costs one missed email, whereas logging afterwards costs a duplicate on every retry.
async function claimSend(partyId, rsvpId) {
  const { error } = await sb
    .from('reminder_sends')
    .insert({ party_id: partyId, rsvp_id: rsvpId, kind: KIND })
  if (!error) return true
  if (error.code === '23505') return false // already sent
  console.error(`  claim failed for rsvp ${rsvpId}:`, error.message)
  return false
}
```

Add a skip counter next to `let sent = 0`:

```js
let skipped = 0
```

Then, inside the `for (const r of rsvps ?? [])` loop, insert the claim **immediately after the `let subject, html` declaration line and before the `if (recapMode)` branch**:

```js
    if (!(await claimSend(party.id, r.id))) {
      skipped++
      continue
    }
```

> **Dry-run caveat, and you must handle it:** without `RESEND_API_KEY` the script only *prints* what it would send — but the claim above still writes a row, so a later real run would skip that guest. Guard it: make `claimSend` return `true` without inserting when `RESEND_KEY` is unset. Add this as the first line of `claimSend`:
>
> ```js
>   if (!RESEND_KEY) return true // dry-run: never claim, so previews stay repeatable
> ```

Finally, update the closing log line to report skips:

```js
console.log(
  `${recapMode ? 'Recap' : 'Reminder'} run complete: ${sent} email(s) ${RESEND_KEY ? 'sent' : 'previewed'}, ` +
    `${skipped} already-sent skipped, across ${parties?.length ?? 0} part(y/ies).`,
)
```

**Step 4: Verify by running it twice**

Seed a party starting ~24h out with an RSVP that has a `reminder_email`, then:

```bash
node --env-file=.env.local scripts/send-reminders.mjs
node --env-file=.env.local scripts/send-reminders.mjs
```

Expected in dry-run (no `RESEND_API_KEY`): both runs preview the same emails and report `0 already-sent skipped` — previews stay repeatable.

With `RESEND_API_KEY` set, the first run sends and the second reports every recipient under `already-sent skipped` and sends nothing.

**Step 5: Commit**

```bash
git add supabase/migrations/0009_reminder_log.sql scripts/send-reminders.mjs
git commit -m "feat: make the reminder job idempotent with a unique per-rsvp send log"
```

---

## Task 5: Privacy policy, terms, and a site footer

**Why:** There are no `/privacy` or `/terms` routes at all. You store guest names, optional reminder email addresses (`rsvps.reminder_email`), user-uploaded photos, and set identity cookies — in the UK. You also need a public privacy-policy URL to submit the Spotify quota-extension request, which is on the critical path and has a multi-week lead time. Getting these pages live early unblocks that application.

**These pages are drafted for you to review — they are not legal advice.** They describe what the code actually does, which is the part a solicitor can't write for you. Read them against your own understanding before launch, and fill in the two `[…]` placeholders.

**Files:**
- Create: `src/app/privacy/page.tsx`
- Create: `src/app/terms/page.tsx`
- Create: `src/components/SiteFooter.tsx`
- Modify: `src/app/layout.tsx`
- Modify: `src/app/globals.css`

**Step 1: Create the footer component**

Create `src/components/SiteFooter.tsx`:

```tsx
import Link from 'next/link'

// Rendered by the root layout on every route, so the legal pages are reachable from
// anywhere a guest can enter — including a party page they landed on from a share
// link, which is where photos and email addresses are actually collected.
export function SiteFooter() {
  return (
    <footer className="site-footer">
      <nav aria-label="Legal">
        <Link href="/privacy">Privacy</Link>
        <span aria-hidden="true"> · </span>
        <Link href="/terms">Terms</Link>
      </nav>
      <p>© {new Date().getFullYear()} YourParties</p>
    </footer>
  )
}
```

**Step 2: Mount it in the root layout**

In `src/app/layout.tsx`, add the import and render the footer after `{children}`:

```tsx
import { SiteFooter } from '@/components/SiteFooter'
```

```tsx
      <body>
        {children}
        <SiteFooter />
      </body>
```

**Step 3: Create the privacy page**

Create `src/app/privacy/page.tsx`:

```tsx
import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Privacy — YourParties' }

// Drafted to describe what the code actually does. Update it whenever you change
// what is collected: the RSVP email field (rsvps.reminder_email), the photo wall
// (0006_photos.sql), the identity cookies (src/lib/identity.ts), or the funnel
// events (src/lib/events.ts).
export default function PrivacyPage() {
  return (
    <main className="shell">
      <header className="page-head">
        <Link href="/" className="back">← YourParties</Link>
        <h1>Privacy</h1>
        <p className="muted">Last updated: 29 July 2026</p>
      </header>

      <div className="prose">
        <p>
          YourParties lets someone create a party page and share one link with their guests.
          There are no accounts and no passwords. This page explains what we store, why, and
          how to get rid of it.
        </p>

        <h2>What we store</h2>
        <ul>
          <li>
            <strong>Party details</strong> — the title, date, location and description the host
            types in, plus any cover image they upload.
          </li>
          <li>
            <strong>What guests add</strong> — the name you type when you RSVP, claim an item or
            add a song, your RSVP status and party size, the songs you suggest, and any photos
            you upload to the party&rsquo;s photo wall.
          </li>
          <li>
            <strong>An optional email address</strong> — only if you choose to enter one when you
            RSVP, and only so we can send you a reminder before the party and a link to the recap
            afterwards. It is never shown to the host, to other guests, or to anyone else, and we
            do not use it for marketing.
          </li>
          <li>
            <strong>Usage events</strong> — we record that a party page was viewed, an item was
            claimed, an RSVP was made and so on, so we can understand whether the product works.
            These records are tied to a random identifier, not to your name or email.
          </li>
        </ul>

        <h2>Cookies</h2>
        <p>
          We set a small number of strictly necessary cookies. They are not used for advertising
          and we do not use third-party analytics or tracking cookies.
        </p>
        <ul>
          <li>
            A per-party cookie containing a random identifier, so the page can show you which
            items and songs are yours and let you change or remove them. It contains no personal
            information and cannot be read by JavaScript.
          </li>
          <li>
            A cookie for hosts, so that returning to your own party page from your host link keeps
            you recognised as the host.
          </li>
        </ul>

        <h2>Who can see what</h2>
        <p>
          Anyone with a party&rsquo;s share link can see that party page — the link is the
          permission. Treat it like an invitation: share it with your guests, not publicly.
          Names, claims, songs and photos on a party page are visible to everyone with that link.
          The host&rsquo;s private admin link is separate and is never shown on the guest page.
        </p>
        <p>
          Email addresses entered at RSVP are the exception: they are stored but never displayed
          to anyone, including the host.
        </p>

        <h2>Who we share it with</h2>
        <p>We do not sell your information. We share it only with the services that run the product:</p>
        <ul>
          <li><strong>Supabase</strong> — database and file storage for everything above.</li>
          <li><strong>Vercel</strong> — hosting for the website itself.</li>
          <li><strong>Resend</strong> — sends the reminder and recap emails, if you gave us an address.</li>
          <li>
            <strong>Anthropic</strong> — if a host uses the optional AI assistant when creating a
            party, what they type in that chat is sent to Anthropic to generate suggestions. Guest
            information is never sent to it.
          </li>
          <li>
            <strong>Spotify</strong> — only if a host chooses to export their party playlist, and
            only after they authorise it.
          </li>
        </ul>

        <h2>How long we keep it</h2>
        <p>
          Party data stays until the party is deleted. A host can delete their party at any time
          from their host dashboard, which permanently removes the party page and everything on
          it: RSVPs, claims, songs, photos and any reminder email addresses. Anonymous usage
          events are kept afterwards so our overall statistics stay accurate; they contain no
          names, emails or free text.
        </p>

        <h2>Your rights</h2>
        <p>
          Under UK data protection law you can ask for a copy of your information, ask us to
          correct or delete it, or object to how we use it. The quickest route is usually the
          product itself — remove your own claims, songs and photos from the party page, or ask
          the host to delete the party. For anything else, email us at{' '}
          <a href="mailto:privacy@yourparties.app">privacy@yourparties.app</a> and we will respond
          within one month. You can also complain to the Information Commissioner&rsquo;s Office
          at <a href="https://ico.org.uk" rel="noopener noreferrer" target="_blank">ico.org.uk</a>.
        </p>

        <h2>Children</h2>
        <p>
          YourParties is not intended for children under 13, and we do not knowingly collect their
          information. If you believe a child has entered information here, email us and we will
          remove it.
        </p>

        <h2>Who we are</h2>
        <p>
          YourParties is operated by [YOUR REGISTERED ENTITY NAME], [YOUR REGISTERED ADDRESS]. For
          any question about this policy, email{' '}
          <a href="mailto:privacy@yourparties.app">privacy@yourparties.app</a>.
        </p>
      </div>
    </main>
  )
}
```

**Step 4: Create the terms page**

Create `src/app/terms/page.tsx`:

```tsx
import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Terms — YourParties' }

export default function TermsPage() {
  return (
    <main className="shell">
      <header className="page-head">
        <Link href="/" className="back">← YourParties</Link>
        <h1>Terms of use</h1>
        <p className="muted">Last updated: 29 July 2026</p>
      </header>

      <div className="prose">
        <h2>The short version</h2>
        <p>
          YourParties is a free tool for organising a party. Be decent to each other, don&rsquo;t
          upload things you shouldn&rsquo;t, and understand that anyone with a party&rsquo;s link
          can see what&rsquo;s on it.
        </p>

        <h2>Using the service</h2>
        <p>
          You must be 13 or older to use YourParties. There are no accounts — a party is controlled
          by whoever holds its host link, and a party page can be opened by anyone holding its
          share link. Keep your host link private; anyone with it can edit or delete your party.
        </p>

        <h2>What you post</h2>
        <p>
          You keep ownership of what you add — party details, names, songs and photos. By adding
          it you give us permission to store and display it on that party&rsquo;s page so the
          service can work.
        </p>
        <p>You agree not to upload anything that:</p>
        <ul>
          <li>is unlawful, harassing, hateful, or sexually explicit;</li>
          <li>shows someone who has not agreed to appear;</li>
          <li>infringes someone else&rsquo;s copyright or other rights; or</li>
          <li>is spam, malware, or an attempt to break the service.</li>
        </ul>
        <p>
          Hosts can remove any photo, RSVP, claim or song from their own party, and can delete the
          party entirely. We can also remove content or a party that breaks these terms.
        </p>

        <h2>Reporting a problem</h2>
        <p>
          If something on a party page shouldn&rsquo;t be there, tell the host first — they can
          remove it immediately from their host dashboard. If that isn&rsquo;t possible, email{' '}
          <a href="mailto:abuse@yourparties.app">abuse@yourparties.app</a> with the party link and
          what&rsquo;s wrong, and we will look at it.
        </p>

        <h2>Payment links</h2>
        <p>
          A host can add a link so guests can chip in. We only allow links to Monzo and PayPal, and
          we are not involved in the payment: we don&rsquo;t process it, hold it, or see it. Any
          money you send is a matter between you and the host, and we can&rsquo;t help recover it.
        </p>

        <h2>Third-party services</h2>
        <p>
          Connecting a party playlist to Spotify is optional and governed by Spotify&rsquo;s own
          terms. The AI assistant that helps hosts draft a party is a suggestion tool — check what
          it produces before you share your party.
        </p>

        <h2>No guarantees</h2>
        <p>
          YourParties is provided free and as-is. We don&rsquo;t promise it will always be
          available or free of errors, and we are not responsible for anything that happens at
          your actual party. Nothing here limits liability that cannot be limited by law.
        </p>

        <h2>Changes</h2>
        <p>
          We may update these terms. If we make a significant change we will update the date at the
          top of this page. Continuing to use the service means you accept the current version.
        </p>

        <h2>Contact</h2>
        <p>
          YourParties is operated by [YOUR REGISTERED ENTITY NAME]. Questions:{' '}
          <a href="mailto:hello@yourparties.app">hello@yourparties.app</a>. These terms are governed
          by the law of England and Wales.
        </p>
      </div>
    </main>
  )
}
```

**Step 5: Add the styles**

Append to `src/app/globals.css`:

```css
/* Long-form legal / prose pages (/privacy, /terms). */
.prose { max-width: 62ch; color: var(--ink); line-height: 1.65; }
.prose h2 { font-size: 1.08rem; margin: 28px 0 8px; }
.prose p, .prose ul { margin: 0 0 14px; }
.prose ul { padding-left: 20px; }
.prose li { margin-bottom: 6px; }
.prose a { color: inherit; text-underline-offset: 2px; }

/* Site-wide footer (root layout) — the only route to the legal pages from a
   party page, which is where photos and email addresses are actually collected. */
.site-footer {
  margin-top: 48px; padding: 24px 20px 32px;
  border-top: 1px solid var(--line);
  text-align: center; font-size: 0.86rem; color: var(--muted);
}
.site-footer nav a { color: inherit; }
.site-footer p { margin: 6px 0 0; }

@media print {
  .site-footer { display: none; }
}
```

> Check the `@media print` block already at the bottom of `globals.css` — it hides everything except `.qr-poster`, so the footer is already hidden when printing a poster. The rule above is belt-and-braces; drop it if it reads as redundant to you.

**Step 6: Fill in the placeholders**

Search for `[YOUR REGISTERED ENTITY NAME]` and `[YOUR REGISTERED ADDRESS]` and replace both. Confirm that `privacy@`, `abuse@` and `hello@yourparties.app` actually deliver somewhere you read — a privacy contact that bounces is worse than none.

Run: `grep -rn "YOUR REGISTERED" src/`
Expected: no output.

**Step 7: Verify and commit**

```bash
npm run typecheck
npm run build
```

Expected: build succeeds and the route table now lists `○ /privacy` and `○ /terms` as static.

Then `npm run dev` and check `/privacy`, `/terms`, and that the footer appears on `/`, `/create` and a party page without breaking the themed party layout.

```bash
git add src/app/privacy/page.tsx src/app/terms/page.tsx src/components/SiteFooter.tsx src/app/layout.tsx src/app/globals.css
git commit -m "feat: add privacy policy, terms of use, and a site-wide footer"
```

---

## Final verification (run before you call this done)

```bash
npx supabase start          # Docker must be running or integration tests fail with "fetch failed"
npm run typecheck           # expect: clean
npx vitest run              # expect: all pass, 0 skipped
npm run build               # expect: success
npm run check:secret-leak   # expect: "OK: no secret key in client bundle"
```

Then walk the loop by hand once, since the action-orchestration and UI paths are not in the automated suite:

1. Create a party at `/create`.
2. Open the guest link in a private window — RSVP with an email, claim an item, add a song, upload a photo.
3. From the host dashboard: remove that photo (Task 2), and confirm it vanishes from the guest page.
4. Run the reminder script twice and confirm the second run skips everything (Task 4).
5. Open `/privacy` and `/terms` from the footer on a party page (Task 5).
6. Delete the party from the Danger zone, confirm `/p/<slug>` 404s, and confirm `scripts/inspect.mjs` still shows its funnel events (Task 3).

## Still blocking launch after this plan — ops, not code

These are unchanged by this work and remain on your critical path:

- **Provision Upstash Redis.** After Task 1 the AI assistant will silently not appear in production until you do. That's the intended behaviour, not a bug.
- **File the Spotify quota-extension request.** Multi-week lead time; needs the `/privacy` URL from Task 5. Ship with `SPOTIFY_DISABLED=1` until it's granted.
- **Production Supabase project, Vercel deploy, domain and DNS.**
- **Verify the Resend sending domain** and put `send-reminders.mjs` on a daily cron (both modes).
- **Confirm your Vercel plan tier.** [route.ts](../../src/app/api/assist/route.ts) sets `maxDuration = 60`, which only takes effect on Pro; on Hobby, AI streams are cut at 10s.
- **Error monitoring** — there is none, and `logEvent` swallows failures by design.
