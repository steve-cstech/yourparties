import { clientIp } from '@/lib/rate-limit'
import { readCapped } from '@/lib/read-capped'
import { apiCreatePartyInput, readableIssues, API_BODY_MAX_BYTES } from '@/lib/validation'
import { createPartyForAgent } from '@/lib/agent-api'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/v1/parties — an assistant creates a party for its user and gets back the
 * host and guest links. Open, with no key, and capped (see src/lib/agent-api.ts for
 * the abuse model, shared with the MCP create_party tool). Documented for assistants
 * in public/llms.txt.
 *
 * Deliberately NO CORS headers: assistants call this server-side, and other websites'
 * browser JS must not create parties from their visitors' IPs. That only holds
 * because a JSON content type is required — it makes every browser cross-origin call
 * a preflighted one, which fails without CORS headers. A text/plain "simple request"
 * would otherwise reach this handler with no preflight at all.
 *
 * Errors are JSON with a readable `message`, because assistants read error text.
 */
export async function POST(req: Request) {
  const contentType = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (contentType !== 'application/json') {
    return Response.json(
      { error: 'unsupported_media_type', message: 'Send the body as JSON with Content-Type: application/json.' },
      { status: 415 },
    )
  }

  // Size first: an honest Content-Length over the cap is refused unread, and
  // readCapped stops a chunked body at the cap.
  const tooLarge = () =>
    Response.json({ error: 'too_large', message: 'The request body is over 64 KB.' }, { status: 413 })
  if (Number(req.headers.get('content-length') ?? 0) > API_BODY_MAX_BYTES) return tooLarge()
  const raw = await readCapped(req, API_BODY_MAX_BYTES)
  if (raw === null) return tooLarge()

  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return Response.json({ error: 'invalid_json', message: 'The request body is not valid JSON.' }, { status: 400 })
  }
  // Validated before the rate limit, so an assistant fixing a typo doesn't spend its
  // hourly budget on requests that never created anything.
  const parsed = apiCreatePartyInput.safeParse(json)
  if (!parsed.success) {
    return Response.json(
      { error: 'invalid_request', message: 'Some fields need fixing.', issues: readableIssues(parsed.error) },
      { status: 400 },
    )
  }

  const result = await createPartyForAgent(parsed.data, await clientIp())
  if (!result.ok) {
    return Response.json(
      { error: result.error, message: result.message },
      {
        status: result.status,
        headers: result.retryAfter ? { 'Retry-After': String(result.retryAfter) } : undefined,
      },
    )
  }
  return Response.json(result.value, { status: 201 })
}
