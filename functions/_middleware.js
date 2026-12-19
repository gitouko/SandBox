/**
 * SandBox's Cloudflare Pages Function (0.3.0): maintenance mode for the hosted editor, enforced by
 * the host. `_routes.json` runs it for /editor and /api/status only; the homepage, help pages and
 * every static file are served without it (and without counting against the Functions quota).
 *
 * The mode is read from the KV namespace bound as SANDBOX_CONTROL (key "mode": "live" or
 * "maintenance"), which the owner changes in the Cloudflare dashboard and which takes effect within
 * about a minute without a new deployment; without that binding, from the SANDBOX_MODE environment
 * variable (which needs a new deployment to change). Anything else, or a failed read, is "live":
 * maintenance is an announcement, not a security boundary, and the editor's source is public anyway.
 *
 * While in maintenance, /editor returns 503 with Retry-After and an explanation, uncached; the home
 * page and help stay available, and pages already open keep working (nothing here can stop them).
 */

/** Headers of the editor page, as public/_headers gives every static file (those rules do not reach Function responses). */
export const PAGE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self' blob: data:; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'",
};

/** "live" or "maintenance", and where it was read. */
export async function readMode(env) {
  try {
    if (env.SANDBOX_CONTROL && typeof env.SANDBOX_CONTROL.get === 'function') {
      const v = await env.SANDBOX_CONTROL.get('mode', { cacheTtl: 60 });
      if (v !== null && v !== undefined) return { mode: String(v).trim() === 'maintenance' ? 'maintenance' : 'live', source: 'kv' };
    }
  } catch (e) {
    console.error('SandBox: reading the maintenance mode failed; serving the editor', e);
  }
  const v = env.SANDBOX_MODE;
  if (v) return { mode: String(v).trim() === 'maintenance' ? 'maintenance' : 'live', source: 'env' };
  return { mode: 'live', source: 'default' };
}

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function maintenancePage(message) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark">
<title>SandBox editor: paused for maintenance</title><link rel="icon" href="/brand/favicon-32.png"><link rel="stylesheet" href="/site.css"></head>
<body><header class="site-header"><a class="site-brand" href="/"><img src="/brand/title-v1-64.webp" alt="SandBox" width="146" height="32"></a><nav class="site-nav" aria-label="Site"><a href="/help/">Help</a></nav></header>
<main><h1>The editor is paused for maintenance</h1>
<p>${escape(message || 'SandBox is being updated. Please try again a little later.')}</p>
<p>Your projects, autosaves and settings are kept in your browser and on your computer; nothing is lost. A SandBox tab that is already open keeps working: save your project to a file there.</p>
<p><a class="button" href="/">SandBox home page</a> <a class="button" href="/help/">Help</a></p></main>
<footer class="site-footer"><p><a href="https://github.com/gitouko/SandBox">Source code</a></p></footer></body></html>`;
}

function withHeaders(response, extra) {
  const r = new Response(response.body, response);
  for (const [k, v] of Object.entries({ ...PAGE_HEADERS, ...extra })) r.headers.set(k, v);
  return r;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  // Preview and per-deployment hosts are never indexed (production: <project>.pages.dev or a custom domain).
  const preview = /^[^.]+\.[^.]+\.pages\.dev$/i.test(url.hostname);
  const robots = preview ? { 'X-Robots-Tag': 'noindex, nofollow' } : {};
  const { mode, source } = await readMode(env);
  if (url.pathname === '/api/status') {
    return new Response(JSON.stringify({ editor: mode, source }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...PAGE_HEADERS, ...robots } });
  }
  if (mode === 'maintenance' && (url.pathname === '/editor' || url.pathname.startsWith('/editor/'))) {
    const retry = /^\d{1,6}$/.test(String(env.SANDBOX_RETRY_AFTER ?? '')) ? String(env.SANDBOX_RETRY_AFTER) : '3600';
    return new Response(request.method === 'HEAD' ? null : maintenancePage(env.SANDBOX_MAINTENANCE_MESSAGE), {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': retry, 'Cache-Control': 'no-store', ...PAGE_HEADERS, ...robots },
    });
  }
  const response = await context.next();
  // The editor page itself must not be cached past a mode change or a new release.
  return withHeaders(response, { ...robots, ...(response.headers.get('Content-Type')?.includes('text/html') ? { 'Cache-Control': 'no-cache' } : {}) });
}
