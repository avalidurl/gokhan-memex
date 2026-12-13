import { mintToken } from '../../../functions/lib/list-token.js'

const FROM = { email: 'newsletter@gokhanturhan.com', name: 'Journal by Gökhan Turhan' }
const REPLY = 'contact@gokhan.vc'
// Signup confirmations (POST /) can still carry a Bcc list; Cloudflare caps To + Cc + Bcc at 50 per email.
const BATCH = 49
const UNSUB_PAGE = 'https://gokhanturhan.com/newsletter/unsubscribe'
// Matches the generic unsubscribe URL in a letter body (not one that already carries a query or path).
const GENERIC_UNSUB = /https:\/\/gokhanturhan\.com\/newsletter\/unsubscribe(?![\w?\/#])/g
// Safety valves for one invocation: Workers allow 10,000 subrequests (each recipient costs two: send + D1 write).
const MAX_PER_RUN = 1000
const TIME_BUDGET_MS = 4 * 60 * 1000
const RATE_RETRIES = [1000, 3000, 8000]

function denied(request, env) {
  const auth = request.headers.get('authorization') || ''
  return !env.MAIL_HOOK || auth !== `Bearer ${env.MAIL_HOOK}`
}

export function unsubUrl(token) {
  return `${UNSUB_PAGE}?t=${encodeURIComponent(token)}`
}

// RFC 2369 / RFC 8058 list headers plus autoresponder suppression, set on every newsletter email.
// List-Id keeps an ASCII display name so no RFC 2047 encoding is needed.
export function newsletterHeaders(url) {
  return {
    'List-Unsubscribe': `<${url}>, <mailto:${FROM.email}?subject=unsubscribe>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    'List-Id': 'Gokhan Turhan journal <journal.gokhanturhan.com>',
    Precedence: 'bulk',
    'Auto-Submitted': 'auto-generated',
    'X-Auto-Response-Suppress': 'OOF, AutoReply',
  }
}

export function personalize(body, url) {
  return typeof body === 'string' ? body.replace(/\{\{UNSUB_URL\}\}/g, url).replace(GENERIC_UNSUB, url) : body
}

async function sendOne(env, { to, bcc, subject, html, text, headers }) {
  const payload = {
    from: FROM,
    to,
    replyTo: REPLY,
    subject: String(subject || '').slice(0, 998),
  }
  if (bcc && bcc.length) payload.bcc = bcc
  if (headers) payload.headers = headers
  if (typeof html === 'string') payload.html = html
  if (typeof text === 'string') payload.text = text
  if (!payload.subject) throw new Error('missing subject')
  return env.EMAIL.send(payload)
}

export default {
  async fetch(request, env) {
    if (request.method !== 'POST') return new Response('POST only', { status: 405 })
    if (denied(request, env)) return new Response('unauthorized', { status: 401 })
    let msg
    try { msg = await request.json() } catch { return new Response('bad json', { status: 400 }) }
    const url = new URL(request.url)
    try {
      if (url.pathname === '/issue') return await issue(env, msg)
      if (url.pathname === '/test') return await test(env, msg)
      const to = typeof msg.to === 'string' ? msg.to.trim() : ''
      const bcc = Array.isArray(msg.bcc) ? msg.bcc.filter((a) => typeof a === 'string' && a.includes('@')) : []
      if (!to.includes('@')) return new Response('missing to', { status: 400 })
      if (1 + bcc.length > BATCH) return new Response('batch', { status: 400 })
      const result = await sendOne(env, { to, bcc, subject: msg.subject, html: msg.html, text: msg.text })
      return Response.json({ ok: true, id: result?.messageId || null })
    } catch (err) {
      return new Response(err && err.code ? String(err.code) : 'send failed', { status: 502 })
    }
  },
}

const STOP_CODES = new Set(['E_DAILY_LIMIT_EXCEEDED', 'E_RATE_LIMIT_EXCEEDED'])

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function record(env, slug, email) {
  await env.FEEDHUB.prepare('INSERT OR IGNORE INTO journal_letter_sent (slug, email, sent_at) VALUES (?1, ?2, ?3)').bind(slug, email.toLowerCase(), Date.now()).run()
}

function letterFor(msg, token) {
  const url = unsubUrl(token)
  return { url, subject: msg.subject, html: personalize(msg.html, url), text: personalize(msg.text, url), headers: newsletterHeaders(url) }
}

// One email, one recipient in To, no Cc or Bcc. A burst limit is retried with backoff; the daily limit stops the run.
async function sendToSubscriber(env, sub, msg) {
  const token = await mintToken(env.UNSUB_LINK_SECRET, sub.id, sub.unsub_token, 'email')
  const letter = letterFor(msg, token)
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await sendOne(env, { to: sub.email, subject: letter.subject, html: letter.html, text: letter.text, headers: letter.headers })
    } catch (err) {
      if (err && err.code === 'E_RATE_LIMIT_EXCEEDED' && attempt < RATE_RETRIES.length) {
        await sleep(RATE_RETRIES[attempt])
        continue
      }
      throw err
    }
  }
}

// Sends one test letter to the list address only, signed for one chosen subscriber row, so headers and links can be checked.
async function test(env, msg) {
  if (!env.UNSUB_LINK_SECRET) return new Response('UNSUB_LINK_SECRET missing', { status: 500 })
  const email = String(msg.subscriber || '').trim().toLowerCase()
  const sub = await env.FEEDHUB.prepare('SELECT id, email, unsub_token FROM subscribers WHERE lower(email) = ?1').bind(email).first()
  if (!sub) return new Response('no such subscriber', { status: 404 })
  const token = await mintToken(env.UNSUB_LINK_SECRET, sub.id, sub.unsub_token, 'email')
  const body = { subject: String(msg.subject || 'Test letter'), html: msg.html || `<p>Test letter. <a href="${UNSUB_PAGE}">unsubscribe</a></p>`, text: msg.text || `Test letter. Unsubscribe: ${UNSUB_PAGE}` }
  const letter = letterFor(body, token)
  const result = await sendOne(env, { to: FROM.email, subject: letter.subject, html: letter.html, text: letter.text, headers: letter.headers })
  return Response.json({ ok: true, id: result?.messageId || null, unsubUrl: letter.url, headers: letter.headers })
}

async function issue(env, msg) {
  const slug = String(msg.slug || '')
  if (!slug || slug.length > 180 || /[\/\\]/.test(slug) || slug.includes('..')) {
    return new Response('slug', { status: 400 })
  }
  if (!env.UNSUB_LINK_SECRET) return new Response('UNSUB_LINK_SECRET missing', { status: 500 })
  await env.FEEDHUB.prepare(
    'CREATE TABLE IF NOT EXISTS journal_letters (slug TEXT PRIMARY KEY, sent_at INTEGER NOT NULL)',
  ).run()
  await env.FEEDHUB.prepare(
    'CREATE TABLE IF NOT EXISTS journal_letter_sent (slug TEXT NOT NULL, email TEXT NOT NULL, sent_at INTEGER NOT NULL, PRIMARY KEY (slug, email))',
  ).run()
  const seen = await env.FEEDHUB.prepare('SELECT slug FROM journal_letters WHERE slug = ?1').bind(slug).first()
  if (seen) return Response.json({ ok: true, skipped: true })
  const rows = await env.FEEDHUB.prepare(
    "SELECT id, email, unsub_token FROM subscribers WHERE email_status = 'active' AND email IS NOT NULL AND length(trim(email)) > 0 AND unsub_token IS NOT NULL ORDER BY email",
  ).all()
  const done = await env.FEEDHUB.prepare('SELECT email FROM journal_letter_sent WHERE slug = ?1').bind(slug).all()
  const doneSet = new Set((done.results || []).map((r) => String(r.email).toLowerCase()))
  const all = (rows.results || []).filter((row) => typeof row.email === 'string' && row.email.includes('@'))
  const todo = all.filter((row) => !doneSet.has(row.email.toLowerCase()))
  // Optional per-call cap so a daily Email Sending quota can be spread over several days.
  const requested = Number.isInteger(msg.maxRecipients) && msg.maxRecipients > 0 ? msg.maxRecipients : Infinity
  const cap = Math.min(requested, MAX_PER_RUN)
  const started = Date.now()
  let sent = 0
  let suppressed = 0
  let failed = 0
  let streak = 0
  let stopped = null
  for (const sub of todo) {
    if (sent >= cap) { stopped = 'CAP_REACHED'; break }
    if (Date.now() - started > TIME_BUDGET_MS) { stopped = 'TIME_BUDGET'; break }
    // Each address is recorded as soon as its message is accepted, so a stop mid-run never causes a resend.
    try {
      await sendToSubscriber(env, sub, msg)
      await record(env, slug, sub.email)
      sent += 1
      streak = 0
    } catch (err) {
      if (err && STOP_CODES.has(err.code)) { stopped = err.code; break }
      if (err && err.code === 'E_RECIPIENT_SUPPRESSED') {
        await record(env, slug, sub.email)
        suppressed += 1
        streak = 0
        continue
      }
      // Any other failure leaves the address unrecorded so the next run retries it.
      failed += 1
      streak += 1
      if (streak >= 5) { stopped = 'REPEATED_FAILURES'; break }
    }
  }
  const remaining = todo.length - sent - suppressed
  if (!stopped && failed > 0) stopped = 'SOME_FAILED'
  if (!stopped && remaining <= 0) {
    await env.FEEDHUB.prepare('INSERT INTO journal_letters (slug, sent_at) VALUES (?1, ?2)').bind(slug, Date.now()).run()
    return Response.json({ ok: true, recipients: sent + doneSet.size, thisRun: sent, suppressed, emails: sent })
  }
  return Response.json({ ok: true, partial: true, stopped, thisRun: sent, suppressed, failed, remaining, emails: sent })
}
