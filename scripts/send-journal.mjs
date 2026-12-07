/**
 * Mail new journal posts from newsletter@gokhanturhan.com.
 * Does nothing unless JOURNAL_SEND=1. Logs counts, never addresses.
 * A row in journal_letters means the slug will not be mailed again.
 * sent_at 0 is the backlog seed, not a delivery.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID
const TOKEN = process.env.CLOUDFLARE_API_TOKEN
const DB = '0165711f-4e9e-4f51-b8bc-75d897afedf1'
const FROM = { address: 'newsletter@gokhanturhan.com', name: 'Journal by Gökhan Turhan' }
const REPLY = 'contact@gokhan.vc'
const BATCH = 50

function fail(msg) {
  console.error(msg)
  process.exit(1)
}

if (process.env.JOURNAL_SEND !== '1') {
  console.log('JOURNAL_SEND is not 1. No letter sent.')
  process.exit(0)
}
if (!ACCOUNT || !TOKEN) fail('CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID is missing.')

async function d1(sql, params = []) {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${DB}/query`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sql, params }),
    },
  )
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.success) fail(`list read failed (${res.status})`)
  return body.result[0].results
}

function field(fm, key) {
  const m = fm.match(new RegExp(`^${key}:\\s*(.*)$`, 'm'))
  if (!m) return ''
  return m[1].trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1')
}

function frontmatter(text) {
  if (!text.startsWith('---\n')) return { title: '', description: '', draft: false }
  const end = text.indexOf('\n---', 4)
  if (end < 0) return { title: '', description: '', draft: false }
  const fm = text.slice(4, end)
  return {
    title: field(fm, 'title'),
    description: field(fm, 'description'),
    draft: /^draft:\s*true\s*$/m.test(fm),
  }
}

function changedPosts() {
  const before = process.env.BEFORE_SHA || ''
  const sha = process.env.GITHUB_SHA || 'HEAD'
  const range = before && !/^0+$/.test(before) ? [before, sha] : ['HEAD~1', 'HEAD']
  const names = execFileSync(
    'git',
    ['diff', '--name-only', '--diff-filter=AM', ...range, '--', 'src/content/blog'],
    { encoding: 'utf8' },
  )
  return names
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => /\.(md|mdx)$/.test(s))
}

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
}

function letter(post) {
  const url = `https://gokhanturhan.com/journal/${post.slug}/`
  const unsub = 'https://gokhanturhan.com/newsletter/unsubscribe'
  const desc = post.description || 'A new post is on the journal.'
  const text = `${post.title}\n\n${desc}\n\n${url}\n\nUnsubscribe: ${unsub}\n`
  const html = `<p><strong>${escapeHtml(post.title)}</strong></p><p>${escapeHtml(desc)}</p><p><a href="${url}">${escapeHtml(url)}</a></p><p><a href="${unsub}">Unsubscribe</a></p>`
  return { subject: post.title.slice(0, 998), text, html }
}

async function sendBatch(message, recipients) {
  const payload = {
    from: FROM,
    to: recipients[0],
    reply_to: REPLY,
    subject: message.subject,
    html: message.html,
    text: message.text,
  }
  if (recipients.length > 1) payload.bcc = recipients.slice(1)
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/email/sending/send`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    },
  )
  if (!res.ok) fail(`send failed (${res.status})`)
  const body = await res.json().catch(() => null)
  if (!body?.success) fail('send rejected')
}

async function main() {
  await d1('CREATE TABLE IF NOT EXISTS journal_letters (slug TEXT PRIMARY KEY, sent_at INTEGER NOT NULL)')
  const files = changedPosts()
  if (!files.length) {
    console.log('No new journal files in this push.')
    return
  }
  const active = (
    await d1(
      "SELECT email FROM subscribers WHERE email_status = 'active' AND email IS NOT NULL AND length(trim(email)) > 0 ORDER BY email",
    )
  ).map((row) => row.email)
  for (const file of files) {
    const slug = basename(file).replace(/\.(md|mdx)$/, '')
    const meta = frontmatter(readFileSync(file, 'utf8'))
    if (meta.draft) {
      console.log(`skip draft ${slug}`)
      continue
    }
    const seen = await d1('SELECT slug FROM journal_letters WHERE slug = ?1', [slug])
    if (seen.length) {
      console.log(`already recorded ${slug}`)
      continue
    }
    if (!meta.title) fail(`missing title for ${slug}`)
    const message = letter({ slug, title: meta.title, description: meta.description })
    let batches = 0
    for (let i = 0; i < active.length; i += BATCH) {
      await sendBatch(message, active.slice(i, i + BATCH))
      batches += 1
    }
    await d1('INSERT INTO journal_letters (slug, sent_at) VALUES (?1, ?2)', [slug, Date.now()])
    console.log(`sent ${slug} to ${active.length} active addresses in ${batches} batches`)
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : 'send failed'))
