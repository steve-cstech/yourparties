// Types for real-parties-core.mjs (plain JS so `node` runs it directly).

export interface ReadoutArgs {
  since: string
  exclude: string[]
  remote: boolean
  json: boolean
}

export interface EventRow {
  name: string
  party_id: string | null
  guest_token: string | null
  props?: Record<string, unknown> | null
  created_at: string
  origin_party_id?: string | null
}

export interface PartyRow {
  id: string
  guest_slug: string
  created_at: string
  pass_on_at: string | null
  origin_party_id: string | null
}

export interface Replies {
  yes: number
  maybe: number
  no: number
}

export interface ReadoutRow {
  slug: string
  created: string
  ref: string | null
  signedIn: boolean
  source: string
  childOf: string | null
  viewers: number
  replies: Replies
  claimed: number
  songs: number
  voted: number
  clicked: number
  clickedBySurface: Record<string, number>
  recapViewers: number
  passOnOn: boolean
  passOnShared: number
  children: { party_id: string | null; days: number | null }[]
}

export interface ReadoutTotals {
  parties: number
  viewers: number
  replies: Replies
  claimed: number
  songs: number
  voted: number
  clicked: number
  recapViewers: number
  passOnShared: number
  children: number
}

export function parseArgs(argv: string[]): ReadoutArgs
export function isLocalUrl(url: string): boolean
export function summarise(input: {
  parties: PartyRow[]
  created: EventRow[]
  events: EventRow[]
  conversions: EventRow[]
}): { rows: ReadoutRow[]; totals: ReadoutTotals }
