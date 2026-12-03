#!/usr/bin/env node
/**
 * Inject a Hugging Face Spaces band into the UBU Clinamen page.
 * Fetches https://huggingface.co/api/spaces?author=gokhanturhan&limit=1000
 * at build time and falls back to src/data/hf-spaces.json if the API fails.
 *
 *   node scripts/inject-hf-spaces.mjs              # dist/ubu/index.html
 *   node scripts/inject-hf-spaces.mjs <html...>    # explicit files (import-ubu)
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const FALLBACK = join(REPO, 'src/data/hf-spaces.json');
const API = 'https://huggingface.co/api/spaces?author=gokhanturhan&limit=1000';
const START = '<!-- hf-spaces-band:start -->';
const END = '<!-- hf-spaces-band:end -->';

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sortSpaces(spaces) {
  return [...spaces].sort((a, b) => {
    const pin = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pin) return pin;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
}

async function loadSpaces() {
  const fallback = JSON.parse(readFileSync(FALLBACK, 'utf8'));
  const cached = sortSpaces(fallback.spaces || []);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(API, {
      signal: ctrl.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'gokhan-memex-ubu-spaces/1.0',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows)) throw new Error('unexpected payload');
    const prev = new Map(cached.map((s) => [s.id, s]));
    const spaces = sortSpaces(
      rows
        .filter((s) => s && s.id && !s.private)
        .map((s) => {
          const id = s.id;
          const name = String(id).split('/')[1] || id;
          const old = prev.get(id) || {};
          return {
            id,
            name,
            title: old.title || name,
            emoji: old.emoji || '',
            url: `https://huggingface.co/spaces/${id}`,
            createdAt: s.createdAt || old.createdAt || '',
            pinned: Boolean(old.pinned),
          };
        }),
    );
    console.log(`hf-spaces: ${spaces.length} from API`);
    return spaces;
  } catch (err) {
    console.warn(`hf-spaces: API unavailable (${err.message}); using fallback (${cached.length})`);
    return cached;
  } finally {
    clearTimeout(timer);
  }
}

function bandHtml(spaces) {
  const items = spaces
    .map((s) => {
      const href = s.url || `https://huggingface.co/spaces/${s.id}`;
      const label = [s.emoji, s.title || s.name].filter(Boolean).join(' ');
      return `    <li><a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a></li>`;
    })
    .join('\n');
  return `${START}
<style>
  .gt-bar{margin:-2.5rem -1.25rem 0;width:auto;}
  .topnav{margin:0 -1.25rem 2.4rem;}
  .hf-spaces{
    --hf-bg:#03353d; --hf-ink:#e8fbff; --hf-muted:#9ad7e0;
    --hf-line:#5ec9d6; --hf-chip:#0a4f5a; --hf-chip-line:#2a8a98; --hf-chip-hover:#0d5e6b;
    margin:0 -1.25rem; background:var(--hf-bg); color:var(--hf-ink);
    border-bottom:2px solid var(--hf-line); padding:.7rem 1rem;
    display:flex; flex-wrap:wrap; align-items:baseline; gap:.55rem .85rem;
    font-size:12.5px; letter-spacing:.04em;
  }
  .hf-spaces .lbl{
    font-size:10.5px; letter-spacing:.2em; text-transform:uppercase;
    color:var(--hf-muted); flex:0 0 auto;
  }
  .hf-spaces ul{
    list-style:none; display:flex; flex-wrap:wrap; gap:.4rem .45rem;
    margin:0; padding:0; flex:1 1 12rem;
  }
  .hf-spaces a{
    display:inline-block; color:var(--hf-ink); background:var(--hf-chip);
    border:1px solid var(--hf-chip-line); text-decoration:none; text-shadow:none;
    padding:.28rem .62rem; letter-spacing:.06em; text-transform:uppercase;
    font-size:11.5px; text-decoration-color:transparent;
  }
  .hf-spaces a:hover{
    color:#ffffff; background:var(--hf-chip-hover); border-color:var(--hf-line);
    text-decoration:none; text-shadow:0 0 8px color-mix(in srgb,var(--hf-line) 50%,transparent);
  }
  @media (prefers-color-scheme:dark){
    .hf-spaces{
      --hf-bg:#021c22; --hf-ink:#e8fbff; --hf-muted:#8fd0d9;
      --hf-line:#6ad4e2; --hf-chip:#03343d; --hf-chip-line:#3a9aa8; --hf-chip-hover:#0a4c57;
    }
  }
  @media (max-width:640px){ .hf-spaces{padding:.65rem .8rem;} }
</style>
<aside class="hf-spaces" aria-label="Hugging Face Spaces">
  <div class="lbl">Spaces</div>
  <ul>
${items}
  </ul>
</aside>
${END}`;
}

function inject(html, spaces) {
  const band = bandHtml(spaces);
  html = html.replace(
    /(\.topnav\{[^}]*?)margin:-2\.5rem -1\.25rem 2\.4rem;/,
    '$1margin:0 -1.25rem 2.4rem;',
  );
  if (html.includes(START) && html.includes(END)) {
    return html.replace(new RegExp(`${START}[\\s\\S]*?${END}`), () => band);
  }
  const re = /(<div class="gt-bar"[^>]*>[\s\S]*?<\/div>\s*)/;
  if (!re.test(html)) {
    throw new Error('no .gt-bar to insert after');
  }
  return html.replace(re, `$1\n${band}\n`);
}

const spaces = await loadSpaces();
if (!spaces.length) {
  console.error('hf-spaces: no spaces to inject');
  process.exit(1);
}

const targets = process.argv.slice(2);
if (targets.length === 0) {
  const p = join(REPO, 'dist/ubu/index.html');
  if (!existsSync(p)) {
    console.error('dist/ubu/index.html missing — run mount-origins first');
    process.exit(1);
  }
  targets.push(p);
}

for (const file of targets) {
  const before = readFileSync(file, 'utf8');
  const after = inject(before, spaces);
  if (after === before) {
    console.log(`hf-spaces: unchanged ${file}`);
  } else {
    writeFileSync(file, after);
    console.log(`hf-spaces: injected ${spaces.length} into ${file}`);
  }
}
