// Read a request body, giving up as soon as it passes `max` bytes. A chunked request
// has no Content-Length, so req.text() would buffer whatever the caller sends before
// any size check could refuse it. Returns null when over the cap. Callers check an
// honest Content-Length first, so most oversized bodies are refused unread.
export async function readCapped(req: Request, max: number): Promise<string | null> {
  if (!req.body) return ''
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}
