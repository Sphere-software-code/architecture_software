// Install as an app (PWA): the manifest, the app icons, the service worker and the page shown without a connection.
// All open before signing in: browsers fetch the manifest and icons without the sign-in cookie.
//
// The service worker keeps only the files every page shares (styles, fonts, the React app's files, the drawing viewers, icons), so pages open
// fast and the viewers load once per release. Pages themselves are never kept: they show one person's data, and a
// phone can be shared. Without a connection, opening a page shows /offline instead of the browser's error.
import { readFileSync } from 'node:fs';
import type { Hono } from 'hono';
import { html } from 'hono/html';
import { BAR, CSS_VER, bare } from './ui.ts';

/** The release (scripts/deploy.sh writes VERSION) and the stylesheet's hash: a new one makes browsers drop the old files. */
const RELEASE = (() => { try { return readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim(); } catch { return `dev-${Date.now().toString(36)}`; } })();
const VERSION = `${RELEASE}-${CSS_VER}`;

/** The page background, as in web/styles.css. */
const BG = '#F3F4F6';

const MANIFEST = JSON.stringify({
  id: '/',
  name: 'Architecture software',
  short_name: 'Architecture',
  description: 'Projects, site visits, tasks and drawings for the studio.',
  start_url: '/today',
  scope: '/',
  display: 'standalone',
  background_color: BG,
  theme_color: BAR,
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
});

const SW = `// Architecture software ${VERSION}
const KEEP = 'as-static-${VERSION}';
const FIRST = ['/offline', '/app.css?v=${CSS_VER}', '/fonts/geist-latin-wght-normal.woff2', '/icons/icon-192.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(KEEP).then((c) => c.addAll(FIRST)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== KEEP).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
const shared = (p) => p === '/app.css' || p.startsWith('/fonts/') || p.startsWith('/viewer/') || p.startsWith('/icons/') || p.startsWith('/app/assets/');
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin !== location.origin) return;
  if (r.mode === 'navigate') {
    e.respondWith(fetch(r).catch(() => caches.match('/offline').then((hit) => hit || Response.error())));
    return;
  }
  if (!shared(u.pathname)) return;
  e.respondWith(caches.open(KEEP).then(async (c) => {
    const hit = await c.match(r);
    if (hit) return hit;
    const res = await fetch(r);
    if (res.ok) await c.put(r, res.clone());
    return res;
  }));
});
`;

/** Paths these routes serve; open before signing in (web/session.ts). */
export const PWA_OPEN = (path: string) => path === '/manifest.webmanifest' || path === '/sw.js' || path === '/offline' || path.startsWith('/icons/');

const ICONS = new Set(['icon-192.png', 'icon-512.png', 'maskable-512.png', 'apple-touch-icon.png']);

export function pwaRoutes(app: Hono): void {
  app.get('/manifest.webmanifest', (c) => c.body(MANIFEST, 200, { 'content-type': 'application/manifest+json', 'cache-control': 'no-cache' }));
  // no-cache: the browser asks each time, so a new release reaches installed apps on their next start.
  app.get('/sw.js', (c) => c.body(SW, 200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' }));
  app.get('/icons/:file', (c) => {
    const file = c.req.param('file');
    if (!ICONS.has(file)) return c.notFound();
    return c.body(readFileSync(new URL(`./pwa/${file}`, import.meta.url)), 200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' });
  });
  app.get('/offline', (c) => c.html(bare('No connection', html`<div class="mx-auto max-w-[480px] pt-10 text-center">
<span aria-hidden="true" class="display mx-auto mb-6 grid size-12 place-items-center rounded-lg bg-accent text-[16px] text-on-accent">AS</span>
<h1>No connection</h1>
<p class="mb-6 text-muted">This page needs the internet. Check your signal, then try again.</p>
<button type="button" onclick="location.reload()">Try again</button></div>`)));
}
