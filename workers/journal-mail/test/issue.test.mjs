// Run: node --test workers/journal-mail/test/
import test from 'node:test'
import assert from 'node:assert/strict'
import worker, { newsletterHeaders } from '../src/index.js'
import { onRequestGet, onRequestPost } from '../../../functions/newsletter/unsubscribe.js'
import { verifyToken } from '../../../functions/lib/list-token.js'

const SECRET = 'test-link-secret'
const GENERIC = 'https://gokhanturhan.com/newsletter/unsubscribe'
const subs = Array.from({ length: 130 }, (_, i) => ({ id: 'id' + i, email: 'sub' + String(i).padStart(3, '0') + '@example.com', unsub_token: 'salt' + i, email_status: 'active' }))

function makeDb(rows, sentRows = []) {
  const sent = new Map(sentRows.map((e) => ['t|' + e, 1]))
  const state = { sent, updates: [], letters: [] }
  const db = {
    state,
    prepare(sql) {
      const st = {
        args: [],
        bind(...a) { st.args = a; return st },
        async run() {
          if (sql.startsWith('INSERT OR IGNORE INTO journal_letter_sent')) sent.set(st.args[0] + '|' + st.args[1], st.args[2])
          if (sql.startsWith('INSERT INTO journal_letters')) state.letters.push(st.args[0])
          if (sql.startsWith('UPDATE subscribers')) state.updates.push(st.args)
          return {}
        },
        async first() {
          if (sql.startsWith('SELECT slug FROM journal_letters')) return state.letters.includes(st.args[0]) ? { slug: st.args[0] } : null
          if (sql.startsWith('SELECT unsub_token')) return rows.find((r) => r.id === st.args[0]) || null
          if (sql.startsWith('SELECT id, email, unsub_token FROM subscribers WHERE lower')) return rows.find((r) => r.email === st.args[0]) || null
          return null
        },
        async all() {
          if (sql.includes('FROM subscribers')) return { results: rows.filter((r) => r.email_status === 'active') }
          if (sql.includes('journal_letter_sent WHERE')) return { results: [...sent.keys()].filter((k) => k.startsWith(st.args[0] + '|')).map((k) => ({ email: k.split('|')[1] })) }
          return { results: [] }
        },
      }
      return st
    },
  }
  return db
}

function makeEnv({ suppressed = new Set(), failOn = new Set(), rows = subs, sentRows = [] } = {}) {
  const sends = []
  const env = {
    MAIL_HOOK: 'hook',
    UNSUB_LINK_SECRET: SECRET,
    EMAIL: {
      async send(p) {
        const to = [p.to].flat()
        if (suppressed.has(to[0])) { const e = new Error('supp'); e.code = 'E_RECIPIENT_SUPPRESSED'; throw e }
        if (failOn.has(to[0])) { const e = new Error('bad'); e.code = 'E_DELIVERY_FAILED'; throw e }
        sends.push(p)
        return { messageId: 'm' + sends.length }
      },
    },
    FEEDHUB: makeDb(rows, sentRows),
  }
  return { env, sends }
}

const html = '<p>Hi</p><p>You are getting this because you signed up. Reply, or <a href="' + GENERIC + '">unsubscribe</a>.</p>'
const text = 'Hi\n\nunsubscribe (' + GENERIC + ').\nUnsubscribe: ' + GENERIC + '\n'

function post(path, body) {
  return new Request('https://w' + path, { method: 'POST', headers: { authorization: 'Bearer hook', 'content-type': 'application/json' }, body: JSON.stringify(body) })
}

test('every send has exactly one recipient, all headers and a valid personal token', async () => {
  const suppressed = new Set(['sub007@example.com'])
  const { env, sends } = makeEnv({ suppressed })
  const res = await worker.fetch(post('/issue', { slug: 's1', subject: 'Subj', html, text }), env)
  const out = await res.json()
  assert.equal(out.ok, true)
  assert.equal(out.suppressed, 1)
  assert.equal(sends.length, 129)
  assert.equal(env.FEEDHUB.state.letters.length, 1)
  for (const p of sends) {
    assert.equal(typeof p.to, 'string')
    assert.equal(p.cc, undefined)
    assert.equal(p.bcc, undefined)
    assert.notEqual(p.to, 'newsletter@gokhanturhan.com')
    const h = p.headers
    const match = h['List-Unsubscribe'].match(/^<(https:\/\/gokhanturhan\.com\/newsletter\/unsubscribe\?t=([^>]+))>, <mailto:newsletter@gokhanturhan\.com\?subject=unsubscribe>$/)
    assert.ok(match, 'List-Unsubscribe shape')
    assert.equal(h['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
    assert.equal(h['List-Id'], 'Gokhan Turhan journal <journal.gokhanturhan.com>')
    assert.equal(h.Precedence, 'bulk')
    assert.equal(h['Auto-Submitted'], 'auto-generated')
    assert.equal(h['X-Auto-Response-Suppress'], 'OOF, AutoReply')
    const row = subs.find((r) => r.email === p.to)
    const verified = await verifyToken(SECRET, env.FEEDHUB, decodeURIComponent(match[2]))
    assert.equal(verified.id, row.id, 'token belongs to the recipient')
    assert.ok(p.html.includes('href="' + match[1] + '"'))
    assert.ok(p.text.includes('(' + match[1] + ').'))
    assert.ok(!p.html.includes(GENERIC + '"') && !p.text.includes(GENERIC + ')'))
  }
  assert.equal(env.FEEDHUB.state.sent.size, 130)
})

test('a token for one subscriber does not verify as another, or with the wrong secret', async () => {
  const { env, sends } = makeEnv()
  await worker.fetch(post('/issue', { slug: 's2', subject: 'S', html, text, maxRecipients: 2 }), env)
  const tok = decodeURIComponent(sends[0].headers['List-Unsubscribe'].match(/t=([^>]+)>/)[1])
  assert.ok(await verifyToken(SECRET, env.FEEDHUB, tok))
  assert.equal(await verifyToken('other', env.FEEDHUB, tok), null)
  const tampered = tok.slice(0, -2) + (tok.endsWith('aa') ? 'bb' : 'aa')
  assert.equal(await verifyToken(SECRET, env.FEEDHUB, tampered), null)
})

test('cap, resume and failure handling', async () => {
  const { env, sends } = makeEnv()
  let out = await (await worker.fetch(post('/issue', { slug: 's3', subject: 'S', html, text, maxRecipients: 50 }), env)).json()
  assert.equal(out.partial, true)
  assert.equal(out.stopped, 'CAP_REACHED')
  assert.equal(sends.length, 50)
  out = await (await worker.fetch(post('/issue', { slug: 's3', subject: 'S', html, text }), env)).json()
  assert.equal(sends.length, 130)
  assert.equal(new Set(sends.map((p) => p.to)).size, 130, 'nobody mailed twice')
  assert.equal(out.recipients, 130)
  const again = await (await worker.fetch(post('/issue', { slug: 's3', subject: 'S', html, text }), env)).json()
  assert.equal(again.skipped, true)

  const f = makeEnv({ failOn: new Set(['sub003@example.com']) })
  const r = await (await worker.fetch(post('/issue', { slug: 's4', subject: 'S', html, text }), f.env)).json()
  assert.equal(r.partial, true)
  assert.equal(r.failed, 1)
  assert.equal(f.sends.length, 129)
  assert.equal(f.env.FEEDHUB.state.letters.length, 0)
})

test('daily limit stops the run without recording the failed address', async () => {
  const { env, sends } = makeEnv()
  const real = env.EMAIL.send
  env.EMAIL.send = async (p) => { if (sends.length >= 10) { const e = new Error('q'); e.code = 'E_DAILY_LIMIT_EXCEEDED'; throw e } return real(p) }
  const out = await (await worker.fetch(post('/issue', { slug: 's5', subject: 'S', html, text }), env)).json()
  assert.equal(out.stopped, 'E_DAILY_LIMIT_EXCEEDED')
  assert.equal(out.thisRun, 10)
  assert.equal(env.FEEDHUB.state.sent.size, 10)
})

test('/issue refuses to send without the signing secret', async () => {
  const { env, sends } = makeEnv()
  delete env.UNSUB_LINK_SECRET
  const res = await worker.fetch(post('/issue', { slug: 's6', subject: 'S', html, text }), env)
  assert.equal(res.status, 500)
  assert.equal(sends.length, 0)
})

test('/test sends one letter to the list address only', async () => {
  const { env, sends } = makeEnv()
  const res = await worker.fetch(post('/test', { subscriber: 'sub001@example.com', subject: 'T', to: 'sub002@example.com' }), env)
  const out = await res.json()
  assert.equal(sends.length, 1)
  assert.equal(sends[0].to, 'newsletter@gokhanturhan.com')
  assert.equal(sends[0].bcc, undefined)
  assert.ok(out.unsubUrl.includes('?t='))
})

test('unsubscribe endpoint: one-click POST, confirm GET, bad token, generic page', async () => {
  const { env, sends } = makeEnv()
  await worker.fetch(post('/issue', { slug: 's7', subject: 'S', html, text, maxRecipients: 1 }), env)
  const link = sends[0].headers['List-Unsubscribe'].match(/<([^>]+)>/)[1]
  const id = subs.find((r) => r.email === sends[0].to).id
  const ctx = (req) => ({ request: req, env })
  const g = await onRequestGet(ctx(new Request(link)))
  assert.equal(g.status, 200)
  assert.equal(env.FEEDHUB.state.updates.length, 0, 'GET does not unsubscribe')
  assert.match(await g.text(), /<form method="post"/)
  const p = await onRequestPost(ctx(new Request(link, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' })))
  assert.equal(p.status, 200)
  assert.deepEqual(env.FEEDHUB.state.updates, [[id]])
  const bad = await onRequestPost(ctx(new Request(link.slice(0, -3) + 'abc', { method: 'POST', body: 'List-Unsubscribe=One-Click' })))
  assert.equal(bad.status, 400)
  assert.equal(env.FEEDHUB.state.updates.length, 1)
  const generic = await onRequestGet(ctx(new Request(GENERIC)))
  assert.match(await generic.text(), /name="email"/)
})

test('header set shape', () => {
  assert.deepEqual(Object.keys(newsletterHeaders('https://x/y')), ['List-Unsubscribe', 'List-Unsubscribe-Post', 'List-Id', 'Precedence', 'Auto-Submitted', 'X-Auto-Response-Suppress'])
})
