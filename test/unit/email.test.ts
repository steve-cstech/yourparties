import { describe, it, expect, vi, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import {
  signInEmail,
  reportAlertEmail,
  recapEmail,
  reminderEmail,
  announcementEmail,
  confirmEmail,
  withUnsubscribeFooter,
  hostAgainEmail,
  bandColours,
  EMAIL_PALETTE,
  EMAIL_MARK_URL,
  outcomeForStatus,
  rateLimitRetryMs,
  sendEmailOutcome,
  RESEND_TIMEOUT_MS,
  type Email,
} from '@/lib/email'
import { OCCASION_COLOURS } from '@/lib/themes'

// The sign-in email can be sent to any address, so it carries no host-written text
// at all: a party title could deliver a short message and a web address from our
// real sending address (security check 2026-11-21, E1).
describe('signInEmail', () => {
  const link = 'https://yourparties.com/auth/verify?token=abc123DEF-_'

  it('says the link saves the party, without naming it', () => {
    const email = signInEmail(link, true)
    expect(email.text).toContain('the party you were looking at')
    expect(email.subject).toBe('Your YourParties sign-in link')
    expect(signInEmail(link, false).text).not.toContain('the party you were looking at')
  })

  it('keeps the sign-in link intact in both bodies', () => {
    const email = signInEmail(link, false)
    expect(email.html).toContain(`href="${link}"`)
    expect(email.text).toContain(link)
  })

  it('states the once-only, 20-minute expiry in both bodies', () => {
    const email = signInEmail(link, false)
    expect(email.text).toContain('once')
    expect(email.text).toContain('20 minutes')
    expect(email.html).toContain('once')
    expect(email.html).toContain('20 minutes')
  })
})

// The recap page drops "Who came" when the host hid the guest list, so the email
// mustn't promise it (showWhoCame mirrors guest_list_visible).
describe('recapEmail', () => {
  const url = 'https://yourparties.com/p/abc'

  it('promises "who came" only when the guest list is visible', () => {
    for (const photos of [0, 3]) {
      const shown = recapEmail('Garden Party', url, 'Sam', photos, true)
      const hidden = recapEmail('Garden Party', url, 'Sam', photos, false)
      expect(shown.text).toMatch(/who came/i)
      expect(hidden.text).not.toMatch(/who came/i)
      expect(hidden.html).not.toMatch(/who came/i)
    }
  })

  it('keeps the photo-first subject either way', () => {
    expect(recapEmail('Garden Party', url, 'Sam', 3, false).subject).toBe('Photos are in: Garden Party')
    expect(recapEmail('Garden Party', url, 'Sam', 0, false).subject).toBe('Recap: Garden Party')
  })
})

// Every template shares one palette: espresso ink on an oatmeal page, the tomato
// accent on the one link, Instrument Sans with a system fallback. The pre-redesign
// blue must not survive anywhere.
describe('email palette', () => {
  const all = [
    signInEmail('https://x.test/verify', true),
    announcementEmail('Party', 'Moved inside', 'https://x.test/p/a'),
    confirmEmail('https://x.test/confirm'),
    reminderEmail('Party', 'Sat 18:00', 'https://x.test/p/a', 'Sam', ['Buns']),
    recapEmail('Party', 'https://x.test/p/a', 'Sam', 3, true),
    withUnsubscribeFooter(recapEmail('Party', 'https://x.test/p/a', 'Sam', 0, false), 'https://x.test/u'),
  ]

  it.each(all.map((e) => [e.subject, e.html] as const))('%s uses the espresso/oatmeal tokens', (_s, html) => {
    expect(html).toContain(EMAIL_PALETTE.ink)
    expect(html).toContain(EMAIL_PALETTE.page)
    expect(html).toContain('Instrument Sans')
    expect(html).not.toMatch(/#2a3bd4|#191a2e|#6b6b7b/i)
  })

  it('renders the button in espresso and keeps the accent for the unsubscribe link only', () => {
    const e = withUnsubscribeFooter(reminderEmail('Party', 'Sat', 'https://x.test/p/a', 'Sam', []), 'https://x.test/u')
    expect(e.html).toContain(`background:${EMAIL_PALETTE.ink}`)
    expect(e.html).toContain(`href="https://x.test/u" style="color:${EMAIL_PALETTE.accent}`)
  })
})

// Every email is one branded document: kept light in dark-mode mail apps, the mark
// and wordmark, a real inbox preview line, the footer.
describe('email wrapper', () => {
  const url = 'https://x.test/p/a'
  const all = [
    signInEmail('https://x.test/verify', false),
    signInEmail('https://x.test/verify', true),
    signInEmail('https://x.test/verify', false, { forApp: true }),
    confirmEmail('https://x.test/confirm'),
    reminderEmail('Party', 'Sat 18 Jul, 19:00', url, 'Sam', ['Buns ×2'], 'bbq'),
    recapEmail('Party', url, 'Sam', 3, true, 'christmas_do'),
    recapEmail('Party', url, 'Sam', 0, false),
    announcementEmail('Party', 'Moved inside', url, null),
    hostAgainEmail('Party', 'https://x.test/create', 'birthday'),
    reportAlertEmail('f@x.test', { slug: 'abc', reason: 'spam', detail: null, photo: false }, 'https://x.test/admin'),
  ]

  it.each(all.map((e, i) => [`${i}: ${e.subject}`, e.html] as const))('%s is branded and light only', (_s, html) => {
    expect(html.startsWith('<!doctype html>')).toBe(true)
    expect(html).toContain('<meta name="color-scheme" content="light only">')
    expect(html).toContain('color-scheme:light only')
    expect(html).toContain(`src="${EMAIL_MARK_URL}"`)
    expect(html).toContain('>YourParties</td>')
    expect(html).toMatch(/<div style="display:none[^"]*">[^<]+/) // the preheader
    expect(html).toContain('One link. Everyone pitches in.')
    expect(html).toMatch(/<h1[^>]*>[^<]+<\/h1>/)
  })

  it('loads the logo from the canonical www host, whatever the site URL', () => {
    expect(EMAIL_MARK_URL).toBe('https://www.yourparties.com/brand/email-mark.png')
  })

  // The privacy page promises every email loads the same logo, with nothing in its
  // address that says who the email went to. These pin that promise.
  it('gives every recipient the same images: the one logo, with nothing added to it', () => {
    const url = new URL(EMAIL_MARK_URL)
    expect(url.protocol).toBe('https:')
    expect(url.search).toBe('')
    expect(url.hash).toBe('')
    // Every email kind, built for one person. Each recipient-specific value goes in
    // somewhere, so an image that carried any of them would show up below.
    const forPerson = (name: string, to: string) => {
      const u = `https://x.test/u?e=${to}`
      return [
        signInEmail(`https://x.test/verify?t=${name}`, false),
        signInEmail(`https://x.test/verify?t=${name}`, true),
        signInEmail(`https://x.test/app-verify?t=${name}`, false, { forApp: true }),
        withUnsubscribeFooter(confirmEmail(`https://x.test/confirm?t=${name}`), u),
        withUnsubscribeFooter(reminderEmail('Party', 'Sat', `https://x.test/p/a?g=${name}`, name, ['Buns'], 'bbq'), u),
        withUnsubscribeFooter(recapEmail('Party', 'https://x.test/p/a', name, 2, true, 'birthday'), u),
        withUnsubscribeFooter(announcementEmail('Party', `Hi ${name}`, 'https://x.test/p/a', 'christmas_do'), u),
        withUnsubscribeFooter(hostAgainEmail('Party', `https://x.test/create?from=${name}`, 'house_party'), u),
        reportAlertEmail(to, { slug: name, reason: 'spam', detail: name, photo: true }, 'https://x.test/admin'),
      ]
    }
    // Every image the HTML could load: <img src>, srcset, and CSS url(...).
    const images = (html: string) => [
      ...[...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0].match(/\ssrc="([^"]*)"/i)?.[1] ?? '(no src)'),
      ...[...html.matchAll(/srcset=/gi)].map(() => '(srcset)'),
      ...[...html.matchAll(/url\(/gi)].map(() => '(css url)'),
    ]
    const a = forPerson('Ada', 'ada@x.test')
    const b = forPerson('Bo', 'bo@x.test')
    a.forEach((e, i) => {
      expect(images(e.html), e.subject).toEqual([EMAIL_MARK_URL])
      expect(images(b[i].html), b[i].subject).toEqual([EMAIL_MARK_URL])
    })
  })

  it('uses the logo address in one place only, exactly as it is', () => {
    // The code with every comment taken out (TypeScript reprints it without them, so a
    // "//" inside a string such as a web address is left alone): notes don't count.
    const codeOnly = (source: string) =>
      ts
        .createPrinter({ removeComments: true })
        .printFile(ts.createSourceFile('x.tsx', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX))
    const srcDir = fileURLToPath(new URL('../../src', import.meta.url))
    const files: string[] = []
    const walk = (dir: string) => {
      for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = path.join(dir, d.name)
        if (d.isDirectory()) walk(f)
        else if (/\.(ts|tsx)$/.test(d.name)) files.push(f)
      }
    }
    walk(srcDir)
    const users = files.filter((f) => {
      const code = codeOnly(fs.readFileSync(f, 'utf8'))
      return code.includes('email-mark') || code.includes('EMAIL_MARK_URL')
    })
    expect(users.map((f) => path.relative(srcDir, f))).toEqual([path.join('lib', 'email.ts')])
    const code = codeOnly(fs.readFileSync(path.join(srcDir, 'lib', 'email.ts'), 'utf8'))
    // The definition, then the one img tag, with the closing quote straight after it.
    expect(code.match(/EMAIL_MARK_URL/g)).toHaveLength(2)
    expect(code).toMatch(new RegExp(`const EMAIL_MARK_URL = ["']${EMAIL_MARK_URL.replace(/[.]/g, '\\.')}["']`))
    expect(code).toContain('<img src="${EMAIL_MARK_URL}"')
  })

  it('gives party emails the occasion band, and espresso when there is none', () => {
    const band = (html: string) => html.match(/<td bgcolor="(#[0-9a-f]{6})"[^>]*border-radius:13px/)?.[1]
    expect(band(reminderEmail('P', 'Sat', url, 'Sam', [], 'bbq').html)).toBe(OCCASION_COLOURS.bbq.deep)
    expect(band(recapEmail('P', url, 'Sam', 0, true, 'christmas_do').html)).toBe(OCCASION_COLOURS.christmas_do.deep)
    expect(band(hostAgainEmail('P', url, 'birthday').html)).toBe(OCCASION_COLOURS.birthday.deep)
    for (const none of [null, undefined, 'custom' as const]) {
      expect(band(announcementEmail('P', 'b', url, none).html)).toBe(OCCASION_COLOURS.none.deep)
    }
    // A key we don't know (or an Object prototype name) falls back, never throws.
    expect(bandColours('nope' as never).deep).toBe(OCCASION_COLOURS.none.deep)
    expect(bandColours('constructor' as never).deep).toBe(OCCASION_COLOURS.none.deep)
  })

  it('keeps the band title over the deep colour (the gradient starts past the middle)', () => {
    const html = reminderEmail('P', 'Sat', url, 'Sam', [], 'kids_party').html
    const { a, deep } = OCCASION_COLOURS.kids_party
    expect(html).toContain(`linear-gradient(110deg,${deep} 0%,${deep} 55%,${a} 100%)`)
  })

  it('puts no band, and so no party text, in the sign-in and confirm emails', () => {
    for (const e of [signInEmail(url, true), signInEmail(url, false, { forApp: true }), confirmEmail(url)]) {
      expect(e.html).not.toContain('border-radius:13px 13px 0 0')
    }
  })

  it('escapes a hostile title and guest name in the band, heading and preheader', () => {
    const evil = '<img src=x onerror=alert(1)>'
    for (const e of [
      reminderEmail(evil, evil, url, evil, [evil], 'bbq'),
      recapEmail(evil, url, evil, 2, true),
      announcementEmail(evil, evil, url),
      hostAgainEmail(evil, url),
    ]) {
      expect(e.html).not.toContain('<img src=x')
      expect(e.html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    }
  })

  it('puts the unsubscribe line inside <body>', () => {
    const e = withUnsubscribeFooter(confirmEmail(url), 'https://x.test/u$&')
    const at = e.html.indexOf('Unsubscribe</a>')
    expect(at).toBeGreaterThan(0)
    expect(at).toBeLessThan(e.html.indexOf('</body>'))
    expect(e.html.endsWith('</body></html>')).toBe(true)
    expect(e.html).toContain('href="https://x.test/u$&amp;"')
  })
})

describe('party email words', () => {
  const url = 'https://x.test/p/a'

  it('reminds a guest what they said they would bring, only when they claimed something', () => {
    const e = reminderEmail('Garden Party', 'Sat 18 Jul, 19:00', url, 'Sam', ['Buns ×2'])
    expect(e.subject).toBe('Coming up: Garden Party, Sat 18 Jul, 19:00')
    expect(e.text).toContain("You said you'd bring: Buns ×2.")
    expect(e.html).toContain('<strong>Buns ×2</strong>')
    expect(reminderEmail('Garden Party', 'Sat', url, 'Sam', []).text).not.toContain('bring')
  })

  it('keeps the host-again why-paragraph, which says what unsubscribe stops', () => {
    const e = hostAgainEmail('Garden Party', 'https://x.test/create')
    for (const body of [e.text, e.html]) expect(body).toContain('stops all our emails to this address')
    // The link may open where the host isn't recognised: the form then comes without
    // the name and place, so nothing in the email promises "one tap".
    expect(e.html).toContain('>Host Garden Party again?')
    for (const body of [e.text, e.html]) expect(body).not.toMatch(/one tap/i)
    // The old list comes back only for a party with a kind the host keeps, so "can".
    for (const body of [e.text, e.html]) expect(body).toMatch(/can start with last time’s bring-list/)
  })
})

describe('reportAlertEmail', () => {
  const adminUrl = 'https://www.yourparties.com/admin'
  const r = { slug: 'abc123', reason: 'harassment' as const, detail: 'they said <b>bad</b> things', photo: true }

  it('has a fixed subject with no slug, title or detail in it', () => {
    const email = reportAlertEmail('f@x.test', r, adminUrl)
    expect(email.subject).toBe('New report on YourParties')
    expect(email.to).toBe('f@x.test')
  })

  it('names the slug, reason and photo, links to the admin page, and escapes the detail', () => {
    const email = reportAlertEmail('f@x.test', r, adminUrl)
    for (const body of [email.text, email.html]) {
      expect(body).toContain('abc123')
      expect(body).toContain('harassment')
      expect(body).toContain('yes')
      expect(body).toContain(adminUrl)
    }
    expect(email.html).not.toContain('<b>bad</b>')
    expect(email.html).toContain('&lt;b&gt;bad&lt;/b&gt;')
    expect(reportAlertEmail('f@x.test', { ...r, photo: false }, adminUrl).text).toContain('Photo involved: no')
  })

  it('truncates the detail to 300 characters and omits it when absent', () => {
    const email = reportAlertEmail('f@x.test', { ...r, detail: 'A'.repeat(300) + 'TAIL' }, adminUrl)
    expect(email.text).not.toContain('TAIL')
    expect(email.html).not.toContain('TAIL')
    expect(email.text).toContain('A'.repeat(299))
    expect(reportAlertEmail('f@x.test', { ...r, detail: null }, adminUrl).text).not.toContain('Detail:')
  })
})

// What a send's answer means for a claim-first sender (guest-mail.ts): 'refused' is
// released for a re-run, 'unknown' is kept (Resend may have taken it).
describe('send outcome', () => {
  const mail: Email = { to: 'a@example.com', subject: 's', html: '<p>h</p>', text: 't' }
  const reply = (status: number, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify({ name: 'x', message: 'y' }), { status, headers })
  // Resend answering from a list; records every call's init.
  const fakeResend = (...replies: (Response | Error)[]) => {
    const calls: RequestInit[] = []
    return {
      calls,
      fetch: async (_url: string, init: RequestInit) => {
        calls.push(init)
        const r = replies.shift()
        if (!r) throw new Error('no more replies')
        if (r instanceof Error) throw r
        return r
      },
    }
  }
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {})
  afterEach(() => vi.restoreAllMocks())

  it('reads Resend statuses: 2xx sent; 401, 403 and 429 refused; anything else unknown', () => {
    expect(outcomeForStatus(200)).toBe('sent')
    expect(outcomeForStatus(201)).toBe('sent')
    for (const s of [401, 403, 429]) expect(outcomeForStatus(s)).toBe('refused')
    for (const s of [400, 404, 409, 422, 500, 502, 503]) expect(outcomeForStatus(s)).toBe('unknown')
  })

  it('waits out a short retry-after, and gives up on a long one', () => {
    expect(rateLimitRetryMs(null)).toBe(1000)
    expect(rateLimitRetryMs('')).toBe(1000)
    expect(rateLimitRetryMs('junk')).toBe(1000)
    expect(rateLimitRetryMs('1')).toBe(1000)
    expect(rateLimitRetryMs('2')).toBe(2000)
    expect(rateLimitRetryMs('0.5')).toBe(500)
    expect(rateLimitRetryMs('3')).toBeNull() // a used-up quota: no retry would fix it
    expect(rateLimitRetryMs('86400')).toBeNull()
    // The HTTP-date form: waited out when it is close, never when it is far.
    const now = Date.parse('2026-12-03T10:00:00Z')
    expect(rateLimitRetryMs('Thu, 03 Dec 2026 10:00:01 GMT', now)).toBe(1000)
    expect(rateLimitRetryMs('Thu, 03 Dec 2026 09:59:00 GMT', now)).toBe(0) // already past
    expect(rateLimitRetryMs('Thu, 03 Dec 2026 10:00:03 GMT', now)).toBeNull()
    expect(rateLimitRetryMs('Fri, 04 Dec 2026 00:00:00 GMT', now)).toBeNull()
  })

  it('sends with a timeout and answers sent', async () => {
    const r = fakeResend(reply(200))
    expect(await sendEmailOutcome(mail, { apiKey: 'k', fetch: r.fetch })).toBe('sent')
    expect(r.calls).toHaveLength(1)
    expect(r.calls[0].signal).toBeInstanceOf(AbortSignal)
    expect(RESEND_TIMEOUT_MS).toBe(8000)
  })

  it('retries a rate-limited send once after retry-after, and answers what the retry got', async () => {
    const slept: number[] = []
    const sleep = async (ms: number) => void slept.push(ms)
    const ok = fakeResend(reply(429, { 'retry-after': '1' }), reply(200))
    expect(await sendEmailOutcome(mail, { apiKey: 'k', fetch: ok.fetch, sleep })).toBe('sent')
    expect(ok.calls).toHaveLength(2)
    expect(slept).toEqual([1000])

    quiet()
    const still = fakeResend(reply(429), reply(429))
    expect(await sendEmailOutcome(mail, { apiKey: 'k', fetch: still.fetch, sleep })).toBe('refused')
    expect(still.calls).toHaveLength(2) // once, never a loop
  })

  it('does not retry a 429 whose retry-after is long (a quota), and answers refused', async () => {
    quiet()
    const r = fakeResend(reply(429, { 'retry-after': '3600' }))
    const sleep = async () => {
      throw new Error('should not wait')
    }
    expect(await sendEmailOutcome(mail, { apiKey: 'k', fetch: r.fetch, sleep })).toBe('refused')
    expect(r.calls).toHaveLength(1)
  })

  it('answers refused for a bad key, unknown for a 5xx or a dropped connection', async () => {
    quiet()
    expect(await sendEmailOutcome(mail, { apiKey: 'k', fetch: fakeResend(reply(401)).fetch })).toBe('refused')
    expect(await sendEmailOutcome(mail, { apiKey: 'k', fetch: fakeResend(reply(403)).fetch })).toBe('refused')
    expect(await sendEmailOutcome(mail, { apiKey: 'k', fetch: fakeResend(reply(500)).fetch })).toBe('unknown')
    expect(await sendEmailOutcome(mail, { apiKey: 'k', fetch: fakeResend(new TypeError('fetch failed')).fetch })).toBe('unknown')
  })

  it('refuses with no key in production, and prints instead outside it', async () => {
    quiet()
    vi.stubEnv('NODE_ENV', 'production')
    try {
      expect(await sendEmailOutcome(mail, { apiKey: undefined })).toBe('refused')
    } finally {
      vi.unstubAllEnvs()
    }
    vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(await sendEmailOutcome(mail, { apiKey: undefined })).toBe('sent')
  })
})
