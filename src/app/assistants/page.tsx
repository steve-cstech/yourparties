import type { Metadata } from 'next'
import Link from 'next/link'
import { BackHome } from '@/components/Logo'
import { siteUrl } from '@/lib/site-url'

export const metadata: Metadata = {
  title: 'Use YourParties from your AI assistant · YourParties',
  description:
    'Ask Claude or another AI assistant to set up your party page: it makes the page and hands you a private host link and an invite link to share.',
  alternates: { canonical: '/assistants' },
}

// What backs each claim here. Re-check the one you touch when you change what backs it:
// - the limits in "If it says it's busy": AGENT_CREATE_PER_IP_HOUR and
//   AGENT_CREATE_GLOBAL_DAY (src/lib/agent-api.ts). The hourly number is written out below
//   and test/unit/assistants-page.test.ts fails if it drifts from the code. The daily total
//   is deliberately not written out. Claude calls the server from Anthropic's own servers,
//   not the user's device, so people using Claude can share the per-address hour.
// - "tells the assistant" the host link goes first and privately: HOST_LINK_FIRST_NOTE
//   (agent-api.ts), sent with every created party. It is an instruction the assistant is
//   given, not something the server can enforce, so the copy says "tells", never "makes sure".
// - what an assistant can do and the tools: src/app/api/mcp/route.ts (create_party and
//   get_party); the fields are apiCreatePartyInput in src/lib/validation.ts.
// - guests' names: the claim is about the two tools, not the assistant (it holds the host
//   link, and with web access could open the public guest page). getPartyForAgent
//   (agent-api.ts) returns the invitation facts and each item's remaining quantity from item
//   sums, never loadGuestData, whose view-model carries names. Keep the copy at "the tools".
// - one shared core: insertParty (src/lib/create-party.ts) is the one way a party is born,
//   for the form, the app, the API and the MCP server. Input is a strict zod schema
//   (apiCreatePartyInput); the limits are checked before anything is written; no CORS
//   headers anywhere under src/app/api, and the REST route needs Content-Type: application/json.
// - the steps in "Try it in Claude" are someone else's interface and will drift: checked
//   2026-12-11 against claude.com/docs/connectors/custom/add-unlisted and
//   support.claude.com/en/articles/11175166 (Customize > Connectors, Add, Add custom
//   connector, "No sign-in", the + menu toggle in a chat, and the free plan's one custom
//   connector). Re-read both when you ship a change here.
// Keep this page free of agent-api.ts (server-only, pulls in Supabase: seo.test.ts imports
// this file for its metadata) and of the analytics components (landing-analytics.test.ts).
export default function AssistantsPage() {
  return (
    <main className="shell">
      <header className="page-head">
        <BackHome />
        <h1>Use YourParties from your AI assistant</h1>
        <p className="muted">
          Tell Claude or another assistant about your party and it sets the page up for you, with a
          bring list ready for guests.
        </p>
      </header>

      <div className="prose">
        <h2>Try it in Claude</h2>
        <ol>
          <li>In Claude, open Customize, then Connectors. Choose Add, then Add custom connector.</li>
          <li>
            Name it YourParties and use this address: <code>{siteUrl()}/api/mcp</code>. Choose
            &ldquo;No sign-in&rdquo;, then Add.
          </li>
          <li>In a chat, make sure it&rsquo;s switched on: the + button, then Connectors.</li>
          <li>
            Ask for your party. For example: &ldquo;Set up a barbecue at mine on Saturday at 2pm
            for about 15 people, with burgers, buns and drinks on the bring list.&rdquo;
          </li>
        </ol>
        <p>
          YourParties asks the assistant to give you the host link first and privately, then the
          invite link to share with your guests. This works on Claude&rsquo;s free plan too, which
          allows one custom connector.
        </p>

        <h2>What your assistant can do</h2>
        <ul>
          <li>
            <strong>Create a party:</strong> the title and occasion, the date, time and time zone,
            the place, your name as host, the bring list and any songs.
          </li>
          <li>
            <strong>Check what&rsquo;s still needed</strong> on the bring list, from the invite
            link.
          </li>
          <li>
            <strong>The tools it uses never return your guests&rsquo; names.</strong> Checking a
            party gives the details and how many of each item are still needed, nothing about who
            replied or who is bringing what.
          </li>
        </ul>

        <h2>Other assistants</h2>
        <p>
          Any assistant that supports remote MCP connectors can use the same address. Anything
          else can use the plain web API. The full guide, written for assistants, is at{' '}
          <Link href="/llms.txt">/llms.txt</Link>.
        </p>

        <h2>If it says it&rsquo;s busy</h2>
        <p>
          New parties made through assistants are capped: 5 an hour from one address, plus a daily
          total for all assistants together. Claude adds parties from Anthropic&rsquo;s servers, so
          people using Claude can share that hourly allowance. &ldquo;Busy&rdquo; may mean other
          people, not you. You can try again later, or <Link href="/create">make the party
          yourself</Link> in about a minute.
        </p>

        <h2>Keeping your party safe</h2>
        <ul>
          <li>
            YourParties tells the assistant to hand you the host link first and privately, and
            never to post it where guests can see it. Open it before you share the invite.
          </li>
          <li>The tools your assistant uses never return guests&rsquo; names.</li>
          <li>
            Guests get what <Link href="/trust">How we treat your guests</Link> promises, however the
            party was made.
          </li>
        </ul>

        <h2>For developers</h2>
        <p>
          The website form, the host app, the web API and the MCP server all make a party through
          the same code. Input is checked strictly and the bad field is named in the error. The
          limits are checked before anything is written, and a web page running in someone&rsquo;s
          browser can&rsquo;t call it. The guide at <Link href="/llms.txt">/llms.txt</Link> has the
          fields and an example request.
        </p>
      </div>
    </main>
  )
}
