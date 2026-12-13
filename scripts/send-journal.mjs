/**
 * Mail new journal posts from newsletter@gokhanturhan.com.
 * Does nothing unless JOURNAL_SEND=1. Logs counts, never addresses.
 * A row in journal_letters means the slug will not be mailed again.
 * sent_at 0 is the backlog seed, not a delivery.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'

const MAIL_URL = (process.env.JOURNAL_MAIL_URL || '').replace(/\/$/, '')
const MAIL_HOOK = process.env.MAIL_HOOK

function fail(msg) {
  console.error(msg)
  process.exit(1)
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
  // Manual run: SEND_SLUG=<slug> mails that one post (workflow_dispatch).
  const only = (process.env.SEND_SLUG || '').trim()
  if (only) {
    // A renamed post can still be dispatched under the slug its letter was mailed with.
    const renamed = { 'on-funding-mechanisms-1': 'on-effective-funding-mechanisms-1' }
    const candidates = [only, renamed[only]].filter(Boolean)
    const hit = candidates.flatMap((n) => ['md', 'mdx'].map((ext) => `src/content/blog/${n}.${ext}`)).find((f) => existsSync(f))
    return hit ? [hit] : []
  }
  const before = process.env.BEFORE_SHA || ''
  const sha = process.env.GITHUB_SHA || 'HEAD'
  const range = before && !/^0+$/.test(before) ? [before, sha] : ['HEAD~1', 'HEAD']
  // Detect renames (-M) so a renamed post shows as R, not A, and is not mailed as new.
  const names = execFileSync(
    'git',
    ['diff', '--name-only', '-M', '--diff-filter=AM', ...range, '--', 'src/content/blog'],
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

function absUrl(src) {
  if (src.startsWith('/')) return `https://gokhanturhan.com${src}`
  return src
}

function inlineText(raw) {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
}

function inlineHtml(raw) {
  const re = /!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*/g
  const parts = []
  let last = 0
  for (const m of raw.matchAll(re)) {
    parts.push(escapeHtml(raw.slice(last, m.index)))
    if (m[2]) parts.push(`<img src="${escapeHtml(absUrl(m[2]))}" alt="${escapeHtml(m[1] || '')}">`)
    else if (m[4]) parts.push(`<a href="${escapeHtml(absUrl(m[4]))}">${escapeHtml(m[3])}</a>`)
    else if (m[5] != null) parts.push(`<code>${escapeHtml(m[5])}</code>`)
    else if (m[6] != null) parts.push(`<strong>${escapeHtml(m[6])}</strong>`)
    else if (m[7] != null) parts.push(`<em>${escapeHtml(m[7])}</em>`)
    last = m.index + m[0].length
  }
  parts.push(escapeHtml(raw.slice(last)))
  return parts.join('')
}

function markdownToText(md) {
  const out = []
  let fence = false
  for (const line of md.split('\n')) {
    if (line.startsWith('```')) {
      fence = !fence
      continue
    }
    if (fence) {
      out.push(line)
      continue
    }
    const heading = line.match(/^#{1,6}\s+(.*)$/)
    if (heading) {
      out.push('', heading[1].trim(), '')
      continue
    }
    const quote = line.match(/^>\s?(.*)$/)
    if (quote) {
      out.push(inlineText(quote[1]))
      continue
    }
    out.push(inlineText(line))
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

function markdownToHtml(md) {
  const blocks = []
  const lines = md.split('\n')
  let i = 0
  const take = (pred) => {
    const buf = []
    while (i < lines.length && pred(lines[i])) buf.push(lines[i++])
    return buf
  }
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i += 1
      continue
    }
    if (line.startsWith('```')) {
      i += 1
      const code = take((l) => !l.startsWith('```'))
      if (i < lines.length && lines[i].startsWith('```')) i += 1
      blocks.push(`<pre>${escapeHtml(code.join('\n'))}</pre>`)
      continue
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) {
      const level = Math.min(heading[1].length, 3)
      blocks.push(`<h${level}>${inlineHtml(heading[2].trim())}</h${level}>`)
      i += 1
      continue
    }
    if (line.startsWith('>')) {
      const quoted = take((l) => l.startsWith('>')).map((l) => l.replace(/^>\s?/, ''))
      blocks.push(`<blockquote><p>${quoted.map(inlineHtml).join('<br>')}</p></blockquote>`)
      continue
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items = take((l) => /^\s*[-*]\s+/.test(l)).map((l) => l.replace(/^\s*[-*]\s+/, ''))
      blocks.push(`<ul>${items.map((item) => `<li>${inlineHtml(item)}</li>`).join('')}</ul>`)
      continue
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = take((l) => /^\s*\d+\.\s+/.test(l)).map((l) => l.replace(/^\s*\d+\.\s+/, ''))
      blocks.push(`<ol>${items.map((item) => `<li>${inlineHtml(item)}</li>`).join('')}</ol>`)
      continue
    }
    if (line.includes('|')) {
      const rows = take((l) => l.includes('|'))
      blocks.push(`<pre>${escapeHtml(rows.join('\n'))}</pre>`)
      continue
    }
    const para = take((l) => l.trim() && !l.startsWith('#') && !l.startsWith('>') && !l.startsWith('```') && !/^\s*[-*]\s+/.test(l) && !/^\s*\d+\.\s+/.test(l) && !l.includes('|'))
    blocks.push(`<p>${para.map(inlineHtml).join('<br>')}</p>`)
  }
  return blocks.join('\n')
}

function bodyAfterFrontmatter(text) {
  if (!text.startsWith('---\n')) return text.trim()
  const end = text.indexOf('\n---', 4)
  if (end < 0) return ''
  return text.slice(end + 4).replace(/^\n+/, '').trim()
}

function letter(post) {
  const url = `https://gokhanturhan.com/journal/${post.slug}/`
  const unsub = 'https://gokhanturhan.com/newsletter/unsubscribe'
  const prose = markdownToText(post.body || '')
  const text = `${post.title}\n\n${prose}\n\n${url}\n\nUnsubscribe: ${unsub}\n`
  const html = `<article><h1>${escapeHtml(post.title)}</h1>\n${markdownToHtml(post.body || '')}\n<p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p><p><a href="${unsub}">Unsubscribe</a></p></article>`
  return { subject: post.title.slice(0, 998), text, html }
}

// A hand-built letter in newsletter-letters/<slug>.{html,txt} replaces the generated one (hero image, figures).
function handBuilt(slug) {
  const html = `newsletter-letters/${slug}.html`
  const text = `newsletter-letters/${slug}.txt`
  if (!existsSync(html) || !existsSync(text)) return null
  return { html: readFileSync(html, 'utf8'), text: readFileSync(text, 'utf8') }
}

async function postIssue(slug, message) {
  const res = await fetch(`${MAIL_URL}/issue`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${MAIL_HOOK}`,
      'content-type': 'application/json',
      'user-agent': 'journal-mail/1.0',
    },
    body: JSON.stringify({
      slug,
      subject: message.subject,
      html: message.html,
      text: message.text,
      ...(process.env.MAX_RECIPIENTS ? { maxRecipients: Number(process.env.MAX_RECIPIENTS) } : {}),
    }),
  })
  if (!res.ok) fail(`send failed (${res.status})`)
  const body = await res.json().catch(() => null)
  if (!body?.ok) fail('send rejected')
  return body
}

async function main() {
  if (process.env.JOURNAL_SEND !== '1') {
    console.log('JOURNAL_SEND is not 1. No letter sent.')
    return
  }
  if (!MAIL_URL || !MAIL_HOOK) fail('JOURNAL_MAIL_URL or MAIL_HOOK is missing.')
  const files = changedPosts()
  if (!files.length) {
    console.log('No new journal files in this push.')
    return
  }
  for (const file of files) {
    // Renamed posts keep the slug their letter was first mailed under, so D1
    // journal_letter_sent keeps skipping everyone who already got it.
    const letterSlugs = { 'on-effective-funding-mechanisms-1': 'on-funding-mechanisms-1' }
    const fileSlug = basename(file).replace(/\.(md|mdx)$/, '')
    const slug = letterSlugs[fileSlug] || fileSlug
    const postFile = ['md', 'mdx'].map((ext) => `src/content/blog/${fileSlug}.${ext}`).find((f) => existsSync(f))
      || ['md', 'mdx'].map((ext) => `src/content/blog/${slug}.${ext}`).find((f) => existsSync(f))
      || file
    const raw = readFileSync(postFile, 'utf8')
    const meta = frontmatter(raw)
    if (meta.draft) {
      console.log(`skip draft ${slug}`)
      continue
    }
    if (!meta.title) fail(`missing title for ${slug}`)
    const message = letter({ slug, title: meta.title, body: bodyAfterFrontmatter(raw) })
    const custom = handBuilt(slug)
    if (custom) Object.assign(message, custom)
    const result = await postIssue(slug, message)
    if (result.skipped) console.log(`already recorded ${slug}`)
    else if (result.partial) console.log(`partial ${slug}: sent ${result.thisRun}, suppressed ${result.suppressed}, ${result.remaining} remain (${result.stopped}). Run again to continue.`)
    else console.log(`sent ${slug} to ${result.recipients} active addresses, one email each (${result.emails} this run)`)
  }
}

export { letter, bodyAfterFrontmatter }

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : ''
if (entry === import.meta.url) {
  main().catch((err) => fail(err instanceof Error ? err.message : 'send failed'))
}
