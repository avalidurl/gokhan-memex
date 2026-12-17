/**
 * Rails on api.gokhanturhan.com: the same-origin proxies to the live product
 * workers, plus the small JSON fixes this host answers itself.
 * Shared by functions/_middleware.js (HTTP) and functions/mcp.js (MCP tools),
 * so both see the same upstreams and the same health answers.
 */

export const API_HOST = 'api.gokhanturhan.com'

const RAIL_HEADERS = [
  'accept', 'accept-language', 'content-type', 'cookie', 'user-agent',
  'authorization', 'payment-signature', 'x-payment',
  'upgrade', 'connection', 'sec-websocket-key', 'sec-websocket-version',
  'sec-websocket-protocol', 'sec-websocket-extensions',
]
// Live workers keep the payable resource URL. A proxied 402 is passed through
// unchanged: rewriting it would break the signature inside the challenge.
const RAILS = [
  ['/curb', 'curb.numetal.xyz', /^\/(v1|mcp|skill\.md|openapi\.json|llms\.txt|llms-full\.txt|\.well-known)(\/|$)/],
  ['/ishtar', 'api.ishtar.numetal.xyz', /^\/(api|health|mcp|skill|openapi\.json|llms\.txt|llms-full\.txt|\.well-known)(\/|$)/],
  // Public numetal.xyz/fees/data is a bulk redirect. The site already reaches
  // the fee JSON through the NUMETAL service binding. Use that same binding.
  ['/numetal', 'numetal.xyz', /^\/(fees\/data|fees\/events|api)(\/|$)/, 'NUMETAL'],
  // status.numetal.xyz now 301s to status.gokhanturhan.com; call it directly.
  ['/status', 'status.gokhanturhan.com', /^\/(status\.json|api)(\/|$)/],
]

const NO_STORE = { 'cache-control': 'no-store', 'cdn-cache-control': 'no-store', 'cloudflare-cdn-cache-control': 'no-store' }
const CORS = { 'access-control-allow-origin': '*' }

export function matchRail(pathname) {
  for (const [prefix, host, api, service] of RAILS) {
    if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) continue
    const rest = pathname.slice(prefix.length) || '/'
    if (api.test(rest)) return { host, rest, service }
  }
  return null
}

export async function proxyRail(request, env, { host, rest, service }, { search } = {}) {
  const url = new URL(request.url)
  let path = rest || '/'
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)
  const upstream = `https://${host}${path}${search ?? url.search}`
  const fwd = new Headers()
  for (const k of RAIL_HEADERS) {
    const v = request.headers.get(k)
    if (v) fwd.set(k, v)
  }
  fwd.set('Origin', `https://${host}`)
  const init = { method: request.method, headers: fwd, redirect: 'manual', cache: 'no-store' }
  if (!['GET', 'HEAD'].includes(request.method)) init.body = await request.arrayBuffer()
  let res
  try {
    const binding = service && env && env[service]
    res = binding ? await binding.fetch(new Request(upstream, init)) : await fetch(upstream, init)
  } catch (e) {
    return Response.json({ error: `The service at ${host} did not answer.` }, { status: 504, headers: NO_STORE })
  }
  const headers = new Headers(res.headers)
  for (const k of ['content-length', 'content-encoding', 'transfer-encoding', 'alt-svc', 'report-to', 'nel', 'strict-transport-security']) headers.delete(k)
  for (const [k, v] of Object.entries(NO_STORE)) headers.set(k, v)
  return new Response(res.body, { status: res.status, headers })
}

// Rails whose worker has no /health of its own. This host answers with a
// probe of one cheap, free JSON read on that rail.
const HEALTH_PROBES = {
  curb: '/curb/v1/offers',
  numetal: '/numetal/fees/data',
  status: '/status/status.json',
}

async function synthHealth(request, env, service) {
  const probe = HEALTH_PROBES[service]
  const rail = matchRail(probe)
  const started = Date.now()
  const getReq = new Request(new URL(probe, `https://${API_HOST}`), { method: 'GET', headers: { accept: 'application/json' } })
  const res = await proxyRail(getReq, env, rail, { search: '' })
  const ms = Date.now() - started
  const type = res.headers.get('content-type') || ''
  let extra = {}
  if (res.status === 200 && type.includes('json') && service === 'status') {
    try {
      const doc = await res.json()
      extra = { counts: doc.counts }
    } catch {}
  } else {
    try { await res.body?.cancel() } catch {}
  }
  const ok = res.status === 200 && type.includes('json')
  return Response.json(
    { ok, service, time: new Date().toISOString(), upstream: { path: probe, status: res.status, ms }, ...extra },
    { status: ok ? 200 : 503, headers: { ...NO_STORE, ...CORS } },
  )
}

function wantsJson(request, url) {
  if (url.searchParams.get('format') === 'json') return true
  const accept = (request.headers.get('accept') || '').toLowerCase()
  return accept.includes('application/json') && !accept.includes('text/html')
}

// plaintext is closed and archived. Its read API is static JSON under
// /plaintext/ on this site; the plaintext-site worker is no longer called.
const PLAINTEXT_STATIC = /^\/plaintext\/(api\/v1\/(?:board|quote|notice\/\d+)|feed\.xml)\/?$/

async function plaintextArchive(request, env, url) {
  if (url.pathname.replace(/\/$/, '') === '/plaintext/health') {
    if (!['GET', 'HEAD'].includes(request.method)) return null
    const res = await env.ASSETS.fetch(new Request(new URL('/plaintext/api/v1/board.json', `https://${API_HOST}`)))
    const ok = res.status === 200
    try { await res.body?.cancel() } catch {}
    return Response.json(
      { ok, service: 'plaintext', archived: true, time: new Date().toISOString(), source: '/plaintext/api/v1/board.json' },
      { status: ok ? 200 : 503, headers: { ...NO_STORE, ...CORS } },
    )
  }
  const m = url.pathname.match(PLAINTEXT_STATIC)
  if (!m) return null
  if (!['GET', 'HEAD'].includes(request.method)) {
    return Response.json({ ok: false, error: 'plaintext is closed to new posts' }, { status: 410, headers: { ...NO_STORE, ...CORS } })
  }
  const file = m[1].endsWith('.xml') ? m[1] : `${m[1]}.json`
  const res = await env.ASSETS.fetch(new Request(new URL(`/plaintext/${file}`, `https://${API_HOST}`), { method: request.method }))
  const headers = new Headers(res.headers)
  headers.set('access-control-allow-origin', '*')
  return new Response(res.body, { status: res.status, headers })
}

/**
 * Answer one API-host path, or return null so the caller falls through.
 * Covers the rails, the synthesized health checks, and the HeartBench JSON view.
 */
export async function routeRail(request, env) {
  const url = new URL(request.url)
  const health = url.pathname.match(/^\/(curb|numetal|status)\/health\/?$/)
  if (health && ['GET', 'HEAD'].includes(request.method)) return synthHealth(request, env, health[1])

  const archived = await plaintextArchive(request, env, url)
  if (archived) return archived

  if (url.pathname.replace(/\/$/, '') === '/ishtar/api/heartbench/view' && request.method === 'GET' && wantsJson(request, url)) {
    const res = await proxyRail(request, env, matchRail('/ishtar/api/heartbench'), { search: '' })
    const headers = new Headers(res.headers)
    headers.set('vary', 'accept')
    headers.set('link', '</ishtar/api/heartbench/view>; rel="alternate"; type="text/html"')
    headers.set('access-control-allow-origin', '*')
    return new Response(res.body, { status: res.status, headers })
  }

  const rail = matchRail(url.pathname)
  if (rail) return proxyRail(request, env, rail)
  return null
}

/**
 * Fetch a fixed API-host path from inside a Function (used by the MCP tools).
 * Catalog JSON comes from ASSETS; everything else goes through routeRail.
 */
export async function fetchApiPath(env, path, init = {}) {
  const request = new Request(new URL(path, `https://${API_HOST}`), init)
  const pathname = new URL(request.url).pathname
  if (pathname === '/apis.json') return env.ASSETS.fetch(new Request(`https://${API_HOST}/api/apis.json`, init))
  if (pathname.startsWith('/api/site/')) return env.ASSETS.fetch(new Request(`https://${API_HOST}${pathname}`, init))
  const res = await routeRail(request, env)
  if (res) return res
  return Response.json({ error: 'not_found' }, { status: 404 })
}
