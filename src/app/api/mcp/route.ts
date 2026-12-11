import { createMcpHandler } from 'mcp-handler'
import { z } from 'zod'
import { clientIp } from '@/lib/rate-limit'
import { apiCreatePartyInput, API_BODY_MAX_BYTES } from '@/lib/validation'
import { readCapped } from '@/lib/read-capped'
import { createPartyForAgent, getPartyForAgent, HOST_LINK_FIRST_NOTE, type AgentResult } from '@/lib/agent-api'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * The MCP endpoint: stateless Streamable HTTP (mcp-handler 2.x), so there are no
 * sessions to keep and nothing to store between requests. Two tools, both through
 * src/lib/agent-api.ts:
 *
 *   create_party  the same schema, core and caps as POST /api/v1/parties. The two
 *                 doors share one rate-limit budget (same keys).
 *   get_party     the invitation's facts and what's still needed. No names.
 *
 * Like the REST endpoint it sends no CORS headers: MCP clients connect server-side.
 */

function toolResult<T>(result: AgentResult<T>) {
  if (!result.ok) return { content: [{ type: 'text' as const, text: result.message }], isError: true }
  return { content: [{ type: 'text' as const, text: JSON.stringify(result.value, null, 2) }] }
}

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      'create_party',
      {
        title: 'Create a party page',
        description:
          'Create a YourParties page: one link the guests open, no app or account, to RSVP, ' +
          'claim what to bring (split quantities) and add songs. Returns host_url and guest_url. ' +
          HOST_LINK_FIRST_NOTE +
          ' starts_at is ISO 8601 with an offset, or a local time like 2026-11-07T19:00 read in time_zone (an IANA name like Europe/Madrid; UK time if omitted); ' +
          'leave it out if the time is not known. Give items to replace the template list.',
        inputSchema: apiCreatePartyInput,
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      async (input) => toolResult(await createPartyForAgent(input, await clientIp())),
    )

    server.registerTool(
      'get_party',
      {
        title: 'Read a party page',
        description:
          'Read a YourParties party from its guest link or slug: title, time (UTC) and its time_zone, place, host ' +
          'name, and each bring-list item with how many are still needed. Never returns names ' +
          'of guests.',
        inputSchema: z.object({
          slug: z.string().trim().min(1).max(300).describe('The guest link (https://…/p/<slug>) or just the slug'),
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ slug }) => toolResult(await getPartyForAgent(slug, await clientIp())),
    )
  },
  {
    serverInfo: { name: 'yourparties', version: '1.0.0' },
    instructions:
      'YourParties makes a shareable party page with an RSVP, a split-aware bring list and a ' +
      'playlist. Create one with create_party, then give your user the host link first and ' +
      'privately, and the guest link to share.',
  },
)

// The REST door's 64 KB cap, here too: the transport would otherwise read up to the
// platform's 4.5 MB before refusing. An honest Content-Length over the cap is
// refused unread; a chunked body is cut off at the cap (readCapped).
async function POST(req: Request): Promise<Response> {
  const tooLarge = () =>
    Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'The request body is over 64 KB.' } },
      { status: 413 },
    )
  if (Number(req.headers.get('content-length') ?? 0) > API_BODY_MAX_BYTES) return tooLarge()
  const raw = await readCapped(req, API_BODY_MAX_BYTES)
  if (raw === null) return tooLarge()
  const headers = new Headers(req.headers)
  headers.delete('content-length')
  headers.delete('transfer-encoding')
  return handler(new Request(req.url, { method: 'POST', headers, body: raw }))
}

export { handler as GET, POST }
