const FROM = { email: 'newsletter@gokhanturhan.com', name: 'Journal by Gökhan Turhan' }
const REPLY = 'contact@gokhan.vc'
const BATCH = 50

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

async function issue(env, msg) {
  const slug = String(msg.slug || '')
  if (!slug || slug.length > 180 || /[\/\\]/.test(slug) || slug.includes('..')) {
    return new Response('slug', { status: 400 })
  }
  await env.FEEDHUB.prepare(
    'CREATE TABLE IF NOT EXISTS journal_letters (slug TEXT PRIMARY KEY, sent_at INTEGER NOT NULL)',
  ).run()
  const seen = await env.FEEDHUB.prepare('SELECT slug FROM journal_letters WHERE slug = ?1').bind(slug).first()
  if (seen) return Response.json({ ok: true, skipped: true })
  const rows = await env.FEEDHUB.prepare(
    "SELECT email FROM subscribers WHERE email_status = 'active' AND email IS NOT NULL AND length(trim(email)) > 0 ORDER BY email",
  ).all()
  const emails = (rows.results || []).map((row) => row.email).filter((email) => typeof email === 'string' && email.includes('@'))
  let batches = 0
  for (let i = 0; i < emails.length; i += BATCH) {
    const batch = emails.slice(i, i + BATCH)
    await sendOne(env, {
      to: batch[0],
      bcc: batch.slice(1),
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
    })
    batches += 1
  }
  await env.FEEDHUB.prepare('INSERT INTO journal_letters (slug, sent_at) VALUES (?1, ?2)').bind(slug, Date.now()).run()
  return Response.json({ ok: true, recipients: emails.length, batches })
}
