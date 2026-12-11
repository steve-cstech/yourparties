import type { SupabaseClient } from '@supabase/supabase-js'
import { imageObjectPaths, markedPath, type VariantKind } from '@/lib/image-variants'

// A MARKED image set in the real local bucket — the original at `<stem>.r1.jpg` and
// every variant beside it — as uploads with variants will store it. The bytes are
// placeholders: these fixtures prove which objects a delete path removes, not what
// they contain. Returns the original's public URL (what a row stores) and the
// object names the set put in the party's folder.
export async function uploadMarkedSet(
  sb: SupabaseClient,
  bucket: string,
  partyId: string,
  kind: VariantKind,
  stem: string,
): Promise<{ url: string; path: string; names: string[] }> {
  const path = markedPath(`${partyId}/${stem}`)
  const paths = imageObjectPaths(path, kind)
  await Promise.all(
    paths.map(async (p) => {
      const contentType = p.endsWith('.webp') ? 'image/webp' : 'image/jpeg'
      const { error } = await sb.storage.from(bucket).upload(p, Buffer.from('x'), { contentType })
      if (error) throw new Error(`upload ${bucket}/${p}: ${error.message}`)
    }),
  )
  return {
    url: sb.storage.from(bucket).getPublicUrl(path).data.publicUrl,
    path,
    names: paths.map((p) => p.slice(partyId.length + 1)).sort(),
  }
}

/** The object names in a party's folder of one bucket, sorted. */
export async function folderNames(sb: SupabaseClient, bucket: string, partyId: string): Promise<string[]> {
  const { data, error } = await sb.storage.from(bucket).list(partyId, { limit: 1000 })
  if (error) throw new Error(error.message)
  return (data ?? []).map((o) => o.name).sort()
}
