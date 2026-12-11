// The live example party's starting set, the one copy behind both doors that fill it:
// the daily reset (refreshDemoParty, demo-refresh.ts, from /api/cron/demo) and the
// first seeding (scripts/seed-demo.mjs). The script loads this file with plain node,
// which strips the types, so it must keep NO runtime imports — `import type` only
// (test/unit/demo-seed.test.ts checks).
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ItemIconKey } from './item-icons'

const DAY_MS = 24 * 60 * 60 * 1000

/** The occasions the example can be: one for each part of the year. */
export type DemoOccasion = 'bbq' | 'christmas_do' | 'house_party'

export interface DemoSet {
  /** The party row's own fields, put back on every reset (the cover is left alone). */
  party: { title: string; location_text: string; vibe: string; headcount_est: number; template_key: DemoOccasion }
  /** `icon` only where the name's guess (guessItemIcon) would draw the wrong thing:
      the landing's hero card shows these, and a leaf for a cheese board reads as clip art. */
  items: readonly { name: string; qty_needed: number; sort: number; icon?: ItemIconKey }[]
  /** Seeded guests' tokens are not 32 hex, so no visitor's cookie can ever match one
      (isGuestToken) and edit their rows. */
  claims: readonly { item: string; guest_token: string; guest_name: string; qty: number }[]
}

// The example follows the calendar, so the landing page never leads with a rooftop
// barbecue in December. The same four guests reply to each (DEMO_RSVPS): Sam claims
// part of the first item, Alex covers one whole item, so every set shows both a
// "still needed" and an "all sorted" row.
export const DEMO_SETS: Record<DemoOccasion, DemoSet> = {
  bbq: {
    party: {
      title: 'Maya\u2019s Rooftop BBQ',
      location_text: 'Roof terrace, 5 High St',
      vibe: 'Sunset drinks & good music',
      headcount_est: 20,
      template_key: 'bbq',
    },
    items: [
      { name: 'Burgers', qty_needed: 10, sort: 0 },
      { name: 'Buns', qty_needed: 10, sort: 1 },
      { name: 'Charcoal', qty_needed: 1, sort: 2 },
      { name: 'Drinks', qty_needed: 12, sort: 3 },
      { name: 'Salad', qty_needed: 3, sort: 4 },
    ],
    claims: [
      { item: 'Burgers', guest_token: 'demo-guest-0', guest_name: 'Sam', qty: 6 },
      { item: 'Drinks', guest_token: 'demo-guest-1', guest_name: 'Jordan', qty: 6 },
      { item: 'Charcoal', guest_token: 'demo-guest-2', guest_name: 'Alex', qty: 1 },
      { item: 'Salad', guest_token: 'demo-guest-3', guest_name: 'Priya', qty: 2 },
    ],
  },
  christmas_do: {
    party: {
      title: 'Maya\u2019s Christmas do',
      location_text: 'Top floor, 5 High St',
      vibe: 'Mulled wine & bad jumpers',
      headcount_est: 20,
      template_key: 'christmas_do',
    },
    items: [
      // Mulled wine first: it is the hero card's part-claimed row, and its glass is
      // the right picture (there is no pie icon for the mince pies).
      { name: 'Mulled wine', qty_needed: 4, sort: 0 },
      { name: 'Mince pies', qty_needed: 12, sort: 1 },
      { name: 'Cheese board', qty_needed: 1, sort: 2, icon: 'plate' },
      { name: 'Crisps', qty_needed: 4, sort: 3 },
      { name: 'Christmas playlist speaker', qty_needed: 1, sort: 4 },
    ],
    claims: [
      { item: 'Mince pies', guest_token: 'demo-guest-0', guest_name: 'Sam', qty: 6 },
      { item: 'Mulled wine', guest_token: 'demo-guest-1', guest_name: 'Jordan', qty: 2 },
      { item: 'Cheese board', guest_token: 'demo-guest-2', guest_name: 'Alex', qty: 1 },
      { item: 'Crisps', guest_token: 'demo-guest-3', guest_name: 'Priya', qty: 2 },
    ],
  },
  house_party: {
    party: {
      title: 'Maya\u2019s Housewarming',
      location_text: 'Flat 3, 5 High St',
      vibe: 'New flat, same playlist',
      headcount_est: 20,
      template_key: 'house_party',
    },
    items: [
      { name: 'Crisps', qty_needed: 6, sort: 0 },
      { name: 'Drinks', qty_needed: 12, sort: 1 },
      { name: 'Speaker', qty_needed: 1, sort: 2 },
      { name: 'Ice', qty_needed: 2, sort: 3 },
      { name: 'Cups', qty_needed: 20, sort: 4 },
    ],
    claims: [
      { item: 'Crisps', guest_token: 'demo-guest-0', guest_name: 'Sam', qty: 3 },
      { item: 'Drinks', guest_token: 'demo-guest-1', guest_name: 'Jordan', qty: 6 },
      { item: 'Speaker', guest_token: 'demo-guest-2', guest_name: 'Alex', qty: 1 },
      { item: 'Ice', guest_token: 'demo-guest-3', guest_name: 'Priya', qty: 1 },
    ],
  },
}

/**
 * Which occasion suits a party on `startsAt` (its UTC date): a barbecue from May to
 * September, a Christmas do from 20 November to 24 December, a housewarming the rest
 * of the year.
 */
export function demoOccasion(startsAt: Date): DemoOccasion {
  const month = startsAt.getUTCMonth()
  const day = startsAt.getUTCDate()
  if (month >= 4 && month <= 8) return 'bbq'
  if ((month === 10 && day >= 20) || (month === 11 && day <= 24)) return 'christmas_do'
  return 'house_party'
}

/** The set a party with this template shows. Anything that isn't one of ours reads as the barbecue. */
export function demoSetFor(templateKey: string | null | undefined): DemoSet {
  return templateKey === 'christmas_do' || templateKey === 'house_party' ? DEMO_SETS[templateKey] : DEMO_SETS.bbq
}

/**
 * The set the landing page should show in place of a stored example that is out of
 * season, or null to show the stored one. The stored party only changes at the daily
 * reset, so after a deploy or a missed run it can be last season's (a rooftop
 * barbecue in December). Only an example that is still one of ours, by template and
 * title, is swapped: one somebody has renamed is shown as it is.
 */
export function demoSetInSeason(
  stored: { templateKey: string | null | undefined; title: string },
  startsAt: Date,
): DemoSet | null {
  const plain = (s: string) => s.replace(/\u2019/g, "'")
  const ours = Object.values(DEMO_SETS).find(
    (set) => set.party.template_key === stored.templateKey && plain(set.party.title) === plain(stored.title),
  )
  const seasonal = DEMO_SETS[demoOccasion(startsAt)]
  return ours && ours !== seasonal ? seasonal : null
}

/** A set's bring list as its page shows it: each item with who's bringing it and what's still needed. */
export function demoBringList(
  set: DemoSet,
): { name: string; icon: ItemIconKey | null; by: string; left: number; claims: { name: string; qty: number }[] }[] {
  return set.items.map((item) => {
    const claims = set.claims.filter((c) => c.item === item.name)
    const claimed = claims.reduce((n, c) => n + c.qty, 0)
    const by = claims.map((c) => (c.qty > 1 ? `${c.guest_name} is bringing ${c.qty}` : c.guest_name)).join(', ')
    return {
      name: item.name,
      icon: item.icon ?? null,
      by,
      left: item.qty_needed - claimed,
      claims: claims.map((c) => ({ name: c.guest_name, qty: c.qty })),
    }
  })
}

/**
 * The four bring-list rows the landing's guest-page picture shows, in the order the
 * live page lists them: `guest`'s own claim (so the picture can draw it as theirs),
 * one covered row, and the first open rows.
 */
export function demoPictureRows(set: DemoSet, guest: string): ReturnType<typeof demoBringList> {
  const list = demoBringList(set)
  // The live page's order: what's still needed first, then what's covered
  // (bring-order.ts), each in list order.
  const ordered = [...list.filter((i) => i.left > 0), ...list.filter((i) => i.left <= 0)]
  const theirs = (i: (typeof list)[number]) => i.claims.some((c) => c.name === guest)
  // Always in: the guest's own row and one covered row ("All sorted"). Then the
  // first rows of the page until there are four, kept in the page's order.
  const keep = new Set([ordered.find(theirs), ordered.find((i) => i.left <= 0)].filter((i) => i !== undefined))
  for (const i of ordered) {
    if (keep.size >= 4) break
    keep.add(i)
  }
  return ordered.filter((i) => keep.has(i))
}

// "Going" drives the headcount on the page and the OG card.
export const DEMO_RSVPS = [
  { guest_token: 'demo-guest-0', guest_name: 'Sam', status: 'yes', party_size: 2 },
  { guest_token: 'demo-guest-1', guest_name: 'Jordan', status: 'yes', party_size: 1 },
  { guest_token: 'demo-guest-2', guest_name: 'Alex', status: 'yes', party_size: 3 },
  { guest_token: 'demo-guest-3', guest_name: 'Priya', status: 'maybe', party_size: 1 },
] as const

export const DEMO_SONGS = [
  { title: 'September', artist: 'Earth, Wind & Fire' },
  { title: 'Sunflower', artist: 'Post Malone' },
  { title: 'Dancing Queen', artist: 'ABBA' },
] as const

/**
 * When the example party is on: the first Saturday at least ten days after `now`'s
 * UTC date, at 18:00 UTC (an evening in the UK). Always 9-17 days ahead, so the
 * example never drifts into recap mode, and the same date for a week at a time
 * (it moves on Thursdays), so a visitor who comes back sees the same party.
 */
export function nextDemoStart(now: Date): Date {
  const at = new Date(now.getTime() + 10 * DAY_MS)
  at.setUTCDate(at.getUTCDate() + ((6 - at.getUTCDay() + 7) % 7))
  at.setUTCHours(18, 0, 0, 0)
  return at
}

/**
 * Insert `set`'s bring-list and claims, and the replies and playlist, into `partyId`, a
 * party the caller has already resolved (and emptied, on a reset). Stops at the
 * first failed insert.
 */
export async function insertDemoRows(
  sb: SupabaseClient,
  partyId: string,
  set: DemoSet,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: items, error: itemsError } = await sb
    .from('items')
    .insert(set.items.map((i) => ({ ...i, party_id: partyId })))
    .select('id, name')
  if (itemsError) return { ok: false, error: `items: ${itemsError.message}` }
  const itemId = new Map((items ?? []).map((i) => [i.name as string, i.id as string]))

  const { error: claimsError } = await sb.from('claims').insert(
    set.claims.map(({ item, ...c }) => ({ ...c, item_id: itemId.get(item), party_id: partyId })),
  )
  if (claimsError) return { ok: false, error: `claims: ${claimsError.message}` }

  const { error: rsvpsError } = await sb.from('rsvps').insert(DEMO_RSVPS.map((r) => ({ ...r, party_id: partyId })))
  if (rsvpsError) return { ok: false, error: `rsvps: ${rsvpsError.message}` }

  const { error: songsError } = await sb
    .from('songs')
    .insert(DEMO_SONGS.map((s) => ({ ...s, party_id: partyId, added_by_name: 'Maya', guest_token: null })))
  if (songsError) return { ok: false, error: `songs: ${songsError.message}` }

  return { ok: true }
}
