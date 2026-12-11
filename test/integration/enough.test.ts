import { describe, it, expect, beforeAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { insertParty, NO_ORIGIN } from '@/lib/create-party'
import { seedItemsFor } from '@/lib/templates'

// "Have we got enough?" at birth: insertParty sizes a template's bring list to the
// host's rough headcount with each item's rule and stores the rule; the assistant
// channel's parties keep the template's amounts; a remix copies the rule. (The
// createParty action's own behaviour is pinned, unchanged, in create-party.test.ts.)
const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SECRET = process.env.SUPABASE_SECRET_KEY
const dbDescribe = SECRET ? describe : describe.skip

let sb: SupabaseClient

const itemsOf = async (partyId: string) =>
  ((await sb.from('items').select('name, qty_needed, per_guests, icon').eq('party_id', partyId).order('sort')).data ?? []) as {
    name: string
    qty_needed: number
    per_guests: number | null
    icon: string | null
  }[]

dbDescribe('insertParty sizes a template to the headcount', () => {
  beforeAll(() => {
    sb = createClient(URL, SECRET as string, { auth: { persistSession: false } })
  })

  it('scales each ruled item to the rough headcount and stores the rule', async () => {
    const { partyId } = await insertParty({
      draft: { title: 'BBQ for 24', template_key: 'bbq', headcount_est: 24 },
      ownerId: null,
      origin: NO_ORIGIN,
      source: 'form',
    })
    expect(await itemsOf(partyId)).toEqual([
      { name: 'Burgers', qty_needed: 24, per_guests: 1, icon: null },
      { name: 'Buns', qty_needed: 24, per_guests: 1, icon: null },
      { name: 'Charcoal', qty_needed: 3, per_guests: 10, icon: null },
      { name: 'Drinks', qty_needed: 24, per_guests: 1, icon: null },
    ])
  })

  it('leaves one-off items alone and keeps the template amounts with no headcount', async () => {
    const sized = await insertParty({
      draft: { title: 'Birthday', template_key: 'birthday', headcount_est: 30 },
      ownerId: null,
      origin: NO_ORIGIN,
      source: 'app',
    })
    const rows = await itemsOf(sized.partyId)
    expect(rows.find((r) => r.name === 'Cake')).toMatchObject({ qty_needed: 1, per_guests: null })
    expect(rows.find((r) => r.name === 'Cups')).toMatchObject({ qty_needed: 30, per_guests: 1 })

    for (const headcount_est of [undefined, 0]) {
      const plain = await insertParty({
        draft: { title: 'BBQ', template_key: 'bbq', headcount_est },
        ownerId: null,
        origin: NO_ORIGIN,
        source: 'form',
      })
      expect((await itemsOf(plain.partyId)).map((r) => [r.name, r.qty_needed])).toEqual(
        seedItemsFor('bbq').map((s) => [s.name, s.qty_needed]),
      )
    }
  })

  it('does not scale for the assistant channel', async () => {
    const { partyId } = await insertParty({
      draft: { title: 'BBQ by assistant', template_key: 'bbq', headcount_est: 24 },
      ownerId: null,
      origin: NO_ORIGIN,
      source: 'agent',
    })
    expect((await itemsOf(partyId)).map((r) => [r.name, r.qty_needed])).toEqual(
      seedItemsFor('bbq').map((s) => [s.name, s.qty_needed]),
    )
  })

  it('a remix copies the rule with the amounts and icons', async () => {
    const origin = await insertParty({
      draft: { title: 'First BBQ', template_key: 'bbq' },
      ownerId: null,
      origin: NO_ORIGIN,
      source: 'form',
    })
    await sb.from('items').update({ qty_needed: 7, icon: 'burger' }).eq('party_id', origin.partyId).eq('name', 'Burgers')
    const { data: o } = await sb.from('parties').select('id, owner_id, template_key, title, location_text, vibe, headcount_est').eq('id', origin.partyId).single()
    const remix = await insertParty({
      draft: { title: 'Second BBQ', template_key: 'bbq', headcount_est: 40 },
      ownerId: null,
      origin: { ...NO_ORIGIN, remixSource: o as never, ownRemix: true },
      source: 'form',
    })
    const rows = await itemsOf(remix.partyId)
    // The remix keeps the origin's amounts (the dashboard proposes new ones as replies come in).
    expect(rows[0]).toEqual({ name: 'Burgers', qty_needed: 7, per_guests: 1, icon: 'burger' })
    expect(rows.map((r) => r.per_guests)).toEqual([1, 1, 10, 1])
  })
})
