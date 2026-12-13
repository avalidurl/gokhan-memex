const FROM = { email: 'newsletter@gokhanturhan.com', name: 'Journal by Gökhan Turhan' }
const REPLY = 'contact@gokhan.vc'
// Cloudflare counts To + Cc + Bcc together, max 50 per email. To is always the list address,
// so each chunk carries at most 49 subscribers in Bcc and no subscriber address is visible.
const BATCH = 49

function denied(request, env) {
  const auth = request.headers.get('authorization') || ''
  return !env.MAIL_HOOK || auth !== `Bearer ${env.MAIL_HOOK}`
}

async function sendOne(env, { to, bcc, subject, html, text }) {
  const payload = {
    from: FROM,
    to,
    replyTo: REPLY,
    subject: String(subject || '').slice(0, 998),
  }
  if (bcc && bcc.length) payload.bcc = bcc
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

async function record(env, slug, emails) {
  if (!emails.length) return
  const stamp = Date.now()
  await env.FEEDHUB.batch(emails.map((email) => env.FEEDHUB.prepare('INSERT OR IGNORE INTO journal_letter_sent (slug, email, sent_at) VALUES (?1, ?2, ?3)').bind(slug, email.toLowerCase(), stamp)))
}

// Records each delivered (or suppressed) address as soon as its message is accepted, so a stop mid-batch never causes a resend.
async function sendBatch(env, slug, batch, msg, tally) {
  try {
    await sendOne(env, { to: FROM.email, bcc: batch.filter((a) => a.toLowerCase() !== FROM.email), subject: msg.subject, html: msg.html, text: msg.text })
    await record(env, slug, batch)
    return batch
  } catch (err) {
    if (err && STOP_CODES.has(err.code)) throw err
    if (!err || err.code !== 'E_RECIPIENT_SUPPRESSED' || batch.length === 1) {
      if (batch.length === 1 && err && err.code === 'E_RECIPIENT_SUPPRESSED') {
        tally.suppressed += 1
        await record(env, slug, batch)
        return []
      }
      throw err
    }
    // A suppressed address rejects the whole message. Bisect to peel it off; rejected sends cost no quota.
    const mid = Math.ceil(batch.length / 2)
    const left = await sendBatch(env, slug, batch.slice(0, mid), msg, tally)
    const right = await sendBatch(env, slug, batch.slice(mid), msg, tally)
    return left.concat(right)
  }
}

async function issue(env, msg) {
  const slug = String(msg.slug || '')
  if (!slug || slug.length > 180 || /[\/\\]/.test(slug) || slug.includes('..')) {
    return new Response('slug', { status: 400 })
  }
  await env.FEEDHUB.prepare(
    'CREATE TABLE IF NOT EXISTS journal_letters (slug TEXT PRIMARY KEY, sent_at INTEGER NOT NULL)',
  ).run()
  await env.FEEDHUB.prepare(
    'CREATE TABLE IF NOT EXISTS journal_letter_sent (slug TEXT NOT NULL, email TEXT NOT NULL, sent_at INTEGER NOT NULL, PRIMARY KEY (slug, email))',
  ).run()
  const seen = await env.FEEDHUB.prepare('SELECT slug FROM journal_letters WHERE slug = ?1').bind(slug).first()
  if (seen) return Response.json({ ok: true, skipped: true })
  const rows = await env.FEEDHUB.prepare(
    "SELECT email FROM subscribers WHERE email_status = 'active' AND email IS NOT NULL AND length(trim(email)) > 0 ORDER BY email",
  ).all()
  const done = await env.FEEDHUB.prepare('SELECT email FROM journal_letter_sent WHERE slug = ?1').bind(slug).all()
  const doneSet = new Set((done.results || []).map((r) => String(r.email).toLowerCase()))
  const all = (rows.results || []).map((row) => row.email).filter((email) => typeof email === 'string' && email.includes('@'))
  const todo = all.filter((email) => !doneSet.has(email.toLowerCase()))
  // Optional per-call cap so a daily Email Sending quota can be spread over several days.
  const cap = Number.isInteger(msg.maxRecipients) && msg.maxRecipients > 0 ? msg.maxRecipients : Infinity
  const tally = { suppressed: 0 }
  let sent = 0
  let batches = 0
  let stopped = null
  for (let i = 0; i < todo.length && sent < cap; i += BATCH) {
    const batch = todo.slice(i, i + Math.min(BATCH, cap - sent))
    try {
      const delivered = await sendBatch(env, slug, batch, msg, tally)
      batches += 1
      sent += delivered.length
    } catch (err) {
      if (err && STOP_CODES.has(err.code)) { stopped = err.code; break }
      throw err
    }
  }
  const remaining = todo.length - sent - tally.suppressed
  if (!stopped && remaining > 0 && sent >= cap) stopped = 'CAP_REACHED'
  if (!stopped && remaining <= 0) {
    await env.FEEDHUB.prepare('INSERT INTO journal_letters (slug, sent_at) VALUES (?1, ?2)').bind(slug, Date.now()).run()
    return Response.json({ ok: true, recipients: sent + doneSet.size, thisRun: sent, suppressed: tally.suppressed, batches })
  }
  return Response.json({ ok: true, partial: true, stopped, thisRun: sent, suppressed: tally.suppressed, remaining, batches })
}
